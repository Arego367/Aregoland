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

import { loadTakeTags } from "@/app/lib/moment-media-receive";
import { announceCirclePending, noteCircleParked, receiptOf, stampReceipt } from "@/app/lib/circle-receipts";
import { circleSending } from "@/app/lib/sending-ledger";
import type { AckId } from "@/app/lib/delivery-pipeline";
import { wireName, type ShareableName } from "@/app/lib/shareable-name";
import { isDeviceId } from "@/app/auth/crypto";
import { isChildAccount } from "@/app/lib/child-lock";
import { sendablePlace } from "@/app/lib/photo-capture-info";
import { ownIdentityForDevice } from "@/app/lib/identities/haus-identity";
import { listIdentities } from "@/app/lib/identities/registry";
import { loadIdentity } from "@/app/auth/identity";
import { loadGroupMembers, isVouchedGroupCoMember, handedOverOwnerIds } from "@/app/lib/menschen-group-members";
import { isUnknownSender } from "@/app/lib/menschen-unknown";
import { isGroupRoomId } from "@/app/lib/room-id";
import type { MomentWire, MomentRevokeMessage, MomentReactMessage, MomentCommentMessage } from "@/app/lib/p2p-manager";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { isProvenFounderActor } from "@/app/lib/group-actor-proof";
import { founderAnchorOf } from "@/app/lib/group-founder-binding";
import { registerSyncPot, syncUpsert, syncResend, syncRemove, definePot } from "@/app/lib/sync-engine";
import { writeLocal, readLocal, dropLocal, localWriteFailure, type LocalWriteFailure, localKey, localKeyFamily, type LocalKey } from "@/app/lib/local-store";
import { readStorage, type StorageRead } from "@/app/lib/storage-read";
import {
  newMomentMediaId, putMomentMedia, getMomentMedia, listMomentMediaMeta, deleteMomentMedia,
  readMomentMediaFlag, writeMomentMediaFlag, type MomentMediaKind, type MomentMediaWaiting, type MomentMediaHoldCause,
} from "@/app/lib/moment-media";
import {
  archiveMoments, readArchivedMoment, readAllArchivedMoments, deleteArchivedMoments,
  archivedMomentMediaIds,
} from "@/app/lib/moment-archive";

/**
 * Herz einer Person — hält den LETZTEN Stand pro Person (Union pro deviceId,
 * LWW über `at`). `on=false` bleibt als Notiz stehen, sonst ließe ein
 * Outbox-Nachzügler mit älterem `on=true` das zurückgenommene Herz wieder
 * aufleben. Die Anzeige zählt nur `on !== false`.
 */
export interface MomentHeart {
  deviceId: string;
  name: ShareableName;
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
  authorName: ShareableName;
  text: string;
  createdAt: string;
}

export interface Moment extends MomentWire {
  /**
   * Komprimierte JPEG-DataURL (clientseitig verkleinert, reist in Chunks).
   *
   * **TRANSIT-Form, nicht Speicher-Form** (1461): So kommt ein Foto herein
   * (Auswahl im Blatt, P2P-Chunks, Geräte-Spiegel) und so geht es wieder
   * hinaus. GESPEICHERT wird es nie — an der Speicher-Grenze nimmt
   * {@link externalizeMomentMedia} die Bytes heraus und der Moment behält nur
   * {@link mediaId}. Ein Moment mit Foto kostete als Text 266.699 Zeichen; nach
   * 19 Stück nahm der ~5-MiB-Schlüsselspeicher der ganzen App nichts mehr an.
   */
  photo?: string;
  /** Video-DataURL (jede Größe, 1490l; reist in Chunks) — TRANSIT wie {@link photo}. */
  video?: string;
  /**
   * Der Verweis in den Medien-Speicher (`moment-media.ts`) — die SPEICHER-Form
   * von Foto/Video. Nur diese Kennung liegt im `localStorage`; die Bytes liegen
   * in der IndexedDB, die auch dann noch annimmt, wenn der Schlüssel-Speicher
   * längst voll ist.
   *
   * Sie gilt für DIESES Gerät. Über die 1:1-Leitung zu einem Kontakt reist sie
   * darum NICHT mit: hinaus nimmt sie {@link inlineMomentMedia} ohne `keepId`
   * wieder heraus, herein lässt sie {@link momentFromWire} gar nicht erst durch
   * (die Positiv-Liste kennt sie nicht). Beim Empfänger bekommt das Medium eine
   * eigene, frische Kennung. Über den Geräte-Spiegel reist sie sehr wohl — dort sollen
   * beide Geräte auf DASSELBE Medium zeigen ({@link internalizeMomentMedia}),
   * genau wie beim Chat-Spiegel.
   */
  mediaId?: string;
  /**
   * Foto oder Video — steht am Eintrag, damit die Kachel ihr Play-Zeichen
   * setzen kann, OHNE die Bytes zu laden (**P10**: geladen wird, was gebraucht
   * wird, wenn es gebraucht wird).
   */
  mediaKind?: MomentMediaKind;
  /**
   * 1490af: the medium is announced but was not taken in (above this device's
   * „Große Dateien laden" value, or a video on mobile data). The moment stands;
   * the bytes wait for the person's „laden". Falls away the moment its medium
   * lies here ({@link settleMediaWaiting}). Never on the wire to a contact
   * ({@link momentFromWire} does not know it).
   */
  mediaWaiting?: MomentMediaWaiting;
  /**
   * 1490bi: STORED form only — the key of this moment's recipient list in
   * {@link MOMENT_RECIPIENT_LISTS_KEY}. `loadMoments` turns it back into
   * `recipients`; no code outside the store ever sees it.
   */
  recipientsRef?: string;
  /**
   * 1490be: what lies here is the SMALL version (a JPEG; for a video its still
   * frame) — the original is at the sender until it is asked for, or does not
   * exist any more (`keepsSmall`). Local, travels with the entry to own devices
   * (so a sister device knows what its bytes are), never to a contact.
   */
  mediaSmall?: true;
  /**
   * 1490bd: the size of the medium that lies here, in bytes — for the tile's
   * size label without loading the medium (**P10**). Local, set where the
   * bytes are stored.
   */
  mediaBytes?: number;
  /**
   * 1490be: the author chose „Bleibt klein" — there is no original anywhere,
   * only the small version. The author's statement about the moment, so it
   * travels on the wire; nothing can ask for an original then.
   */
  keepsSmall?: true;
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
  removedBy?: { name: ShareableName; at: string };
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
 * Die Gruppe eines Moments, den ich hier liegen habe (1477) — für den
 * Konto-Beleg am Sende-Weg. Rücknahme, Herz und Kommentar tragen die Kennung
 * nicht im Paket; woraus der Absender sie nimmt, steht nur hier.
 *
 * Bewusst OHNE die Beglaubigungs-Schranke von {@link moderationGroupIdOf}: dort
 * entscheidet sie über ein RECHT, hier nur darüber, welchem Beleg das Paket
 * beigelegt wird. Ein Beleg für die falsche Gruppe nützt niemandem — der
 * Empfänger prüft ihn gegen seinen eigenen Spiegel und verwirft ihn dann.
 */
export function sendingGroupIdOfMoment(momentId: string): string | undefined {
  if (!momentId) return undefined;
  const m = loadMoments().find((x) => x.id === momentId);
  return typeof m?.groupId === "string" && m.groupId ? m.groupId : undefined;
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
  if (list.some((id) => id === deviceId || isSenderAccountProven(id, deviceId))) return true;
  // 2950n: the author named an owner who has since handed the group over
  // (checked chain, card 11.41). The right goes with the group: whoever is
  // `owner` in MY mirror now may moderate what the author entrusted to a
  // former owner — otherwise every moment from before the handover would be
  // beyond moderation for good.
  const handedGroupId = moderationGroupIdOf(moment);
  const formerOwners = handedOverOwnerIds(handedGroupId);
  if (formerOwners.size > 0 && list.some((id) => formerOwners.has(id))
    && loadGroupMembers(handedGroupId).some((m) => m.role === "owner"
      && (m.deviceId === deviceId || isSenderAccountProven(m.deviceId, deviceId)))) return true;
  // 1673: Die Gründerin am Ersatzgerät. Die Liste des Autors benennt ihren
  // Mitglieds-Eintrag — ein Gerät, das inzwischen abgemeldet sein kann, und
  // dann verbindet nichts mehr das handelnde Gerät mit dieser Kennung. Bei einer
  // GEBUNDENEN Gruppe muss es das auch nicht: der Autor hat die Gründerin
  // benannt, wenn seine Liste den Eintrag trägt, der in MEINEM Spiegel `owner`
  // ist — und der entsteht dort ausschließlich aus dem Gründer-Nachweis gegen
  // den Anker (11.35). Dass das handelnde Gerät für diesen Anker steht, sagt
  // der geprüfte Gründer-Beleg. Beide Quellen bleiben also nötig.
  const groupId = moderationGroupIdOf(moment);
  if (!isProvenBoundFounder(groupId, deviceId)) return false;
  const owners = new Set(loadGroupMembers(groupId).filter((m) => m.role === "owner").map((m) => m.deviceId));
  return list.some((id) => owners.has(id));
}

/**
 * Steht `deviceId` nachweislich für den Anker der GEBUNDENEN Gruppe (1673)?
 * Bei einer Kennung der alten Sorte immer nein — sie hat keinen Anker, den ein
 * Beleg treffen könnte. Und nur für eine Gruppe, die ich kenne.
 */
function isProvenBoundFounder(groupId: string, deviceId: string): boolean {
  if (!groupId || !deviceId || founderAnchorOf(groupId) === null) return false;
  if (loadGroupMembers(groupId).length === 0) return false;
  // 2950n: handed over — the anchor speaks for the founder, and she left.
  if (handedOverOwnerIds(groupId).size > 0) return false;
  return isProvenFounderActor(groupId, deviceId);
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

// ── Die Medien-Grenze (1461) ─────────────────────────────────────────────────
//
// DAS IST DIE EINZIGE STELLE, an der Bytes und Eintrag getrennt werden. Alles
// DAVOR (Auswahl im Blatt, P2P-Chunks, Geräte-Spiegel) arbeitet mit
// `photo`/`video`, alles DANACH (localStorage, Outbox, Anzeige) mit `mediaId`.
// Wer einen Moment mit Bytes ablegen will, ruft hier zuerst durch.
//
// Warum überhaupt: Der Schlüssel-Speicher fasst rund 5 MiB für die GANZE App.
// Ein Moment mit Foto kostete darin 266.699 Zeichen (gemessen 1445b, im echten
// Chromium bestätigt) — nach 19 Momenten nahm die App gar nichts mehr an, kein
// Termin, kein Kontakt, keine Zustellung ans Kind. Ein Moment mit Kurzvideo
// (~4,2 Mio. Zeichen) füllte sie mit einem einzigen Stück. Der 200er-Deckel
// unten wurde damit nie erreicht; er ist jetzt endlich erreichbar.

/** Trägt der Moment ein Medium — egal ob als Verweis oder (noch) als Bytes? */
export function momentHasMedia(moment: Moment | null | undefined): boolean {
  return !!(moment?.mediaId || moment?.photo || moment?.video);
}

/** Foto oder Video, OHNE die Bytes anzufassen (`null` = kein Medium). */
export function momentMediaKind(moment: Moment | null | undefined): MomentMediaKind | null {
  if (moment?.mediaKind) return moment.mediaKind;
  if (moment?.video) return "video";
  if (moment?.photo) return "photo";
  return null;
}

/**
 * Die Bytes unter einer GEGEBENEN Kennung ablegen und aus dem Moment nehmen.
 *
 * Scheitert das Ablegen (Datenbank zu, weil ein anderer Tab die alte Fassung
 * hält; Platte voll; gar kein IndexedDB), bleibt der Moment UNVERÄNDERT — die
 * Bytes stecken dann wie früher inline. Lieber ein Foto im engen
 * Schlüssel-Speicher als ein Eintrag, der auf ein Medium zeigt, das es nicht
 * gibt; und der Umzug versucht es beim nächsten Lauf erneut. Gleiche Regel wie
 * `externalizeMedia` im Chat.
 */
async function storeMomentMedia(moment: Moment, id: string, small?: string): Promise<Moment> {
  const dataUrl = moment.photo ?? moment.video;
  if (!dataUrl) return moment;
  const kind: MomentMediaKind = moment.video ? "video" : "photo";
  try {
    await putMomentMedia({ id, kind, dataUrl, storedAt: new Date().toISOString() });
    // 1490bd: the small version in its own record (`momentSmallId`); without it the medium still stands.
    if (small) await putMomentMedia({ id: momentSmallId(id), kind: "photo", dataUrl: small, storedAt: new Date().toISOString() }).catch(() => {});
  } catch {
    return moment;
  }
  // 1490bd: the size the tile shows, without loading the medium.
  const out: Moment = { ...moment, mediaId: id, mediaKind: kind, mediaBytes: dataUrlBytes(dataUrl) };
  delete out.photo;
  delete out.video;
  return out;
}

/**
 * Bytes → Medien-Speicher, FRISCHE Kennung. Der Weg für alles, was von außen
 * kommt oder hier entsteht: der eigene Post und das Paket eines Kontakts.
 *
 * Der Unterschied zu {@link internalizeMomentMedia} ist der ganze Punkt: was vom
 * KONTAKT kommt, bekommt hier eine eigene Kennung (seine gilt bei ihm), was vom
 * EIGENEN Gerät gespiegelt wird, behält seine.
 */
export async function externalizeMomentMedia(moment: Moment, small?: string): Promise<Moment> {
  if (!moment.photo && !moment.video) return moment;
  return storeMomentMedia(moment, newMomentMediaId(), small);
}

/** 1490be: the longest edge of the small version — enough to see the picture on a phone. */
export const MOMENT_SMALL_MAX_EDGE = 640;

/**
 * 1490be: the small version of a medium — a JPEG, for a video its still frame.
 * `null` where it cannot be made (no canvas, a video the browser cannot read):
 * then everyone gets the original as before.
 */
export async function makeMomentSmall(dataUrl: string, kind: MomentMediaKind): Promise<string | null> {
  try {
    const { dataUrlToBlob, makeImagePreview, makeVideoPreview } = await import("@/app/lib/media-preview");
    const blob = dataUrlToBlob(dataUrl)?.blob;
    if (!blob) return null;
    return kind === "video" ? await makeVideoPreview(blob, MOMENT_SMALL_MAX_EDGE) : await makeImagePreview(blob, MOMENT_SMALL_MAX_EDGE);
  } catch {
    return null;
  }
}

/** Bytes of a data URL's payload (base64 → bytes), for the size a receiver is told. */
function dataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  return Math.floor(((dataUrl.length - comma - 1) * 3) / 4);
}

/**
 * 1490be: what goes to a member who reads the small form: the small version and
 * how big the original is (0 = there is none, „Bleibt klein"). `null` = no
 * small version here — then the member gets what lies here, as before.
 */
export async function momentSmallForWire(moment: Moment): Promise<{ small: string; originalBytes: number; kind: MomentMediaKind } | null> {
  if (!moment.mediaId) return null;
  try {
    const media = await getMomentMedia(moment.mediaId);
    if (!media?.dataUrl) return null;
    const kind: MomentMediaKind = moment.mediaKind ?? media.kind;
    // Only the small version lies here: there is no original to name (a receiver, or „Bleibt klein").
    if (moment.mediaSmall) return { small: media.dataUrl, originalBytes: 0, kind };
    const small = (await getMomentMedia(momentSmallId(moment.mediaId)).catch(() => null))?.dataUrl || media.preview;
    if (!small) return null;
    return { small, originalBytes: dataUrlBytes(media.dataUrl), kind };
  } catch {
    return null;
  }
}

/**
 * Bytes → Medien-Speicher unter der MITGEREISTEN Kennung. Der Weg für den
 * Geräte-Spiegel: beide meiner Geräte sollen auf dasselbe Medium zeigen, sonst
 * zeigte der gespiegelte Eintrag drüben ins Leere.
 */
export async function internalizeMomentMedia(moment: Moment): Promise<Moment> {
  if (!moment.photo && !moment.video) return moment;
  if (!moment.mediaId) return externalizeMomentMedia(moment);
  return storeMomentMedia(moment, moment.mediaId);
}

/**
 * Die Bytes für die Reise wieder anhängen — Gegenstück zu
 * {@link externalizeMomentMedia}. `keepId: true` für den Geräte-Spiegel (die
 * Kennung reist mit), sonst für die Leitung zum Kontakt (sie bleibt hier).
 *
 * `null` heißt: der Eintrag trägt einen Verweis, aber die Bytes liegen nicht
 * (mehr) hier — Aufräum-Lauf, verdrängte IndexedDB, ein anderer Tab hält die
 * Datenbank. Dann geht der Moment NICHT hinaus. Ein Moment ohne sein Bild ist
 * nicht der Moment, den jemand geteilt hat; ihn trotzdem zu senden hieße, beim
 * Empfänger eine leere Stelle zu erzeugen, die er nie wieder füllt (dieselbe
 * Linie wie `inlineMediaForWire` im Chat).
 */
export async function inlineMomentMedia(moment: Moment, keepId = false): Promise<Moment | null> {
  if (!moment.mediaId) return moment; // reiner Text, oder Bestand mit Bytes am Eintrag
  if (moment.photo || moment.video) return moment;
  let media: Awaited<ReturnType<typeof getMomentMedia>> = null;
  try {
    media = await getMomentMedia(moment.mediaId);
  } catch {
    return null;
  }
  if (!media?.dataUrl) return null;
  const withBytes: Moment = media.kind === "video"
    ? { ...moment, video: media.dataUrl }
    : { ...moment, photo: media.dataUrl };
  if (keepId) return withBytes;
  const out = { ...withBytes };
  delete out.mediaId;
  delete out.mediaKind;
  // 1490be: this device's own state of the medium never goes to a contact.
  delete out.mediaSmall;
  delete out.mediaWaiting;
  delete out.mediaBytes;
  return out;
}

/**
 * The displayable address of a medium — for the tile and the full view.
 * `value: null` means: checked, not here; `failure`: the device could not
 * check — only the first may say „liegt nicht auf diesem Gerät" (0.1.69).
 */
export async function readMomentMediaUrl(mediaId: string): Promise<StorageRead<string>> {
  if (!mediaId) return { value: null, failure: null };
  return readStorage(async () => {
    const media = await getMomentMedia(mediaId);
    // 1490bq: the original lies in the own cloud — what shows here is the small version.
    if (media?.inCloud) return (await getMomentMedia(momentSmallId(mediaId)))?.dataUrl || null;
    return media?.dataUrl || null;
  });
}

/**
 * 1490bq: did the cleanup rule move this medium's original to the own cloud?
 * Then what lies here is the small version, and „Original laden" fetches the
 * original from there ({@link fetchMomentOriginalFromCloud}).
 */
export async function isMomentOriginalInCloud(mediaId: string): Promise<boolean> {
  if (!mediaId) return false;
  try {
    return (await getMomentMedia(mediaId))?.inCloud === true;
  } catch {
    return false;
  }
}

/**
 * 1490bq: „Original laden" — the original of a medium the cleanup rule moved,
 * from the own cloud, for display only: it is not stored here again (the rule
 * would take it right back). `null`: the cloud is not reachable or holds no
 * copy — the small version stays. No Aregoland server on the way (the way of
 * the diary, `fetchDiaryMediaOriginal`).
 */
export async function fetchMomentOriginalFromCloud(mediaId: string): Promise<string | null> {
  if (!mediaId) return null;
  try {
    const { fetchBinaryItemFromCloud } = await import("@/app/lib/cloud-backup-engine");
    const blob = await fetchBinaryItemFromCloud("kreis", mediaId);
    if (!blob) return null;
    const dataUrl = await blob.text();
    return dataUrl.startsWith("data:") ? dataUrl : null;
  } catch {
    return null;
  }
}

/**
 * 1490bq: take a medium's original off this device — ONLY for an id the caller
 * has just proven to lie in the own cloud (851: never the only copy). The small
 * version stays in its own record (made here if it is missing); without one,
 * nothing happens — every moment stays visible. `storedAt` is kept, so the
 * backup sees the item unchanged and its `read` refuses it anyway.
 *
 * `true` = the original is gone from here and the record says where it is.
 */
export async function reduceMomentOriginalToCloud(mediaId: string): Promise<boolean> {
  try {
    const media = await getMomentMedia(mediaId);
    if (!media || media.inCloud || !media.dataUrl) return false;
    const smallId = momentSmallId(mediaId);
    if (!(await getMomentMedia(smallId))?.dataUrl) {
      const small = media.preview || (await makeMomentSmall(media.dataUrl, media.kind));
      if (!small) return false;
      await putMomentMedia({ id: smallId, kind: "photo", dataUrl: small, storedAt: media.storedAt });
    }
    await putMomentMedia({ id: mediaId, kind: media.kind, dataUrl: "", inCloud: true, storedAt: media.storedAt });
    return true;
  } catch {
    return false;
  }
}

/**
 * Die Bytes wegwerfen, auf die kein Moment mehr zeigt. Blind im Ergebnis: ein
 * gescheitertes Löschen kostet nur Platz im großzügigen Medien-Speicher, und
 * der Aufräum-Lauf ({@link sweepOrphanedMomentMedia}) holt es nach.
 */
function dropMomentMedia(ids: readonly (string | undefined)[]): void {
  const clean = ids.filter((id): id is string => !!id);
  if (!clean.length) return;
  // 1490bd: the small version goes with its medium.
  void deleteMomentMedia([...clean, ...clean.map(momentSmallId)]).catch(() => { /* der Aufräum-Lauf holt es */ });
}

/**
 * 1490bd: where the small version of a medium lies — its own record beside the
 * medium, so a tile can show it without loading a whole video (**P10**). It
 * hangs on the medium's id: whatever references the medium references it, and
 * the orphan sweep and every drop treat both as one.
 */
export function momentSmallId(mediaId: string): string {
  return `${mediaId}.s`;
}

/** 1490bd: the small version of this moment's medium, or `null` (none here). */
export async function readMomentSmallUrl(moment: Moment): Promise<string | null> {
  if (!moment.mediaId) return null;
  try {
    // A receiver's medium IS the small version (`mediaSmall`).
    if (moment.mediaSmall) return (await getMomentMedia(moment.mediaId))?.dataUrl || null;
    return (await getMomentMedia(momentSmallId(moment.mediaId)))?.dataUrl || null;
  } catch {
    return null;
  }
}

export const MOMENTS_KEY = localKey("aregoland_moments", { travels: "pot", pot: "moment" });

// ── Empfänger-Listen, je Liste einmal (1490bi) ──────────────────────────────

/**
 * 1490bi: the recipient lists of the stored moments, each distinct list ONCE.
 *
 * Every moment carries its whole recipient list — in a group of 100 people that
 * was about 7,200 characters per entry, nearly all of it the list, and the same
 * list again on every moment of that group, in the feed AND in every line's
 * outbox. Stored, an entry now names its list (`recipientsRef`) and the list
 * lies here once; `loadMoments`/`loadMomentPending` hand out the entries as
 * before, with the list filled in. Nothing outside this file sees the
 * difference, and nothing on the wire changes: what leaves the device is the
 * whole moment.
 */
export const MOMENT_RECIPIENT_LISTS_KEY = localKey("aregoland_moments_recipients", {
  stays: "device",
  why: "Die Empfänger-Listen der gespeicherten Momente, je Liste einmal (1490bi) — eine Speicher-Form des Feeds und der wartenden Pakete. Zu den eigenen Geräten reisen die Momente ausgepackt (Topf moment); in die eigene Wolke geht der Schlüssel mit der Kategorie Kreis.",
});

type RecipientList = Moment["recipients"];
type RecipientTable = Record<string, RecipientList>;

/** A list shorter than this stays in its entry — the pointer would cost about as much. */
const RECIPIENT_LIST_MIN = 3;

/** cyrb53: a 53-bit string hash — the key of a list (collisions are checked anyway). */
function hash53(str: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function readRecipientTable(): RecipientTable {
  try {
    const raw = JSON.parse(localStorage.getItem(MOMENT_RECIPIENT_LISTS_KEY) ?? "{}");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const out: RecipientTable = Object.create(null);
    for (const [k, v] of Object.entries(raw)) if (Array.isArray(v)) out[k] = v as RecipientList;
    return out;
  } catch {
    return {};
  }
}

/** The key of this list in the table — added if new. `changed` tells the caller to write the table. */
function recipientRef(list: RecipientList, table: RecipientTable, changed: { v: boolean }): string {
  const json = JSON.stringify(list);
  const base = `rl-${hash53(json)}`;
  for (let n = 0; ; n++) {
    const key = n === 0 ? base : `${base}-${n}`;
    const have = table[key];
    if (have === undefined) { table[key] = list; changed.v = true; return key; }
    if (JSON.stringify(have) === json) return key;
  }
}

/** Stored form: the list goes into the table, the entry keeps its key. */
function compactMoment(m: Moment, table: RecipientTable, changed: { v: boolean }): Moment {
  if (!m || !Array.isArray(m.recipients) || m.recipients.length < RECIPIENT_LIST_MIN) return m;
  const { recipients, ...rest } = m;
  return { ...rest, recipientsRef: recipientRef(recipients, table, changed) } as Moment;
}

/**
 * Handed-out form: the list filled in. An entry whose list is missing from the
 * table (a damaged or half-restored store) keeps an empty list — it is shown in
 * no group and sent to nobody, never to someone it was not meant for.
 */
function expandMoment(m: Moment, table: RecipientTable): Moment {
  if (!m || typeof m !== "object" || typeof m.recipientsRef !== "string") return m;
  const { recipientsRef, ...rest } = m;
  return { ...rest, recipients: table[recipientsRef] ?? [] } as Moment;
}

/** Write the table first, then the entries: an entry never points at a list that is not stored. */
function storeCompact(key: LocalKey, entries: unknown[], table: RecipientTable, changed: { v: boolean }): boolean {
  if (changed.v && !writeLocal(MOMENT_RECIPIENT_LISTS_KEY, JSON.stringify(table))) return false;
  return writeLocal(key, JSON.stringify(entries));
}

/** The feed in its stored form (1490bi) — every writer of the feed goes through here. */
function storeFeed(list: Moment[]): boolean {
  const table = readRecipientTable();
  const changed = { v: false };
  return storeCompact(MOMENTS_KEY, list.map((m) => compactMoment(m, table, changed)), table, changed);
}

/** One line's outbox in its stored form — a waiting post points at its list like a feed entry. */
function storePending(roomId: string, items: PendingMomentItem[]): boolean {
  const table = readRecipientTable();
  const changed = { v: false };
  const out = items.map((x) => (x?.kind === "post" && x.moment ? { ...x, moment: compactMoment(x.moment, table, changed) } : x));
  return storeCompact(pendingKey(roomId), out, table, changed);
}

/**
 * Drop the lists nothing points at any more (a group's membership changed, its
 * moments left). Run with the daily media sweep, which reads feed and outboxes
 * anyway; a list that is still pointed at is never touched.
 */
function sweepRecipientLists(): void {
  const table = readRecipientTable();
  const keys = Object.keys(table);
  if (keys.length === 0) return;
  const used = new Set<string>();
  const take = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const m of list as Moment[]) if (typeof m?.recipientsRef === "string") used.add(m.recipientsRef);
  };
  take(JSON.parse(localStorage.getItem(MOMENTS_KEY) ?? "[]"));
  for (const roomId of listMomentPendingRooms()) {
    const raw = JSON.parse(localStorage.getItem(pendingKey(roomId)) ?? "[]") as PendingMomentItem[];
    if (Array.isArray(raw)) take(raw.filter((x) => x?.kind === "post").map((x) => (x as { moment: Moment }).moment));
  }
  const unused = keys.filter((k) => !used.has(k));
  if (unused.length === 0) return;
  for (const k of unused) delete table[k];
  writeLocal(MOMENT_RECIPIENT_LISTS_KEY, JSON.stringify(table));
}
/**
 * Deckel des WARMEN Feeds: die neuesten N Momente liegen im Schlüssel-Speicher.
 *
 * Was darüber hinausgeht, wird seit 1493 in den kalten Bestand UMGEZOGEN
 * (`moment-archive.ts`) — nicht mehr weggeworfen. Bis dahin schnitt
 * {@link writeMoments} hier einfach ab: der 201. Beitrag löschte den ältesten
 * still und endgültig, auch aus der eigenen Wolke (das Kategorie-Paket trug
 * genau diese schon gedeckelte Liste). Das war eigenständiges Aufräumen, und
 * genau das hat Aras in 940 ausgeschlossen — „einen Hinweis geben, aber nicht
 * eigenständig aufräumen".
 *
 * Die Zahl bleibt bei 200, und sie ist KEIN Speicher-Limit: sie schützt den
 * warmen Weg. `KreisScreen` liest den ganzen Feed bei 21 verschiedenen
 * Ereignissen neu, darunter jede eingehende Chat-Nachricht — gemessen (1490d)
 * 14 ms je Ereignis bei 200 Momenten einer 100er-Gruppe, 70 ms bei 1 000; ein
 * Handy liegt 3–6× darüber (**P10**). Wie viele Momente ein Mensch am Ende
 * SIEHT, ist eine andere Frage und gehört zu Idee 1490.
 */
const MOMENTS_CAP = 200;
/**
 * Wie viele Momente EIN Durchgang des Umzugs mitnimmt. Der Umzug läuft in
 * Schleife weiter, solange noch etwas über dem Deckel liegt — die Stückelung
 * hält nur die einzelne Datenbank-Transaktion klein.
 */
const MOMENTS_ARCHIVE_BATCH = 200;
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const MOMENTS_PENDING_PREFIX = "aregoland_moments_pending_";
const PENDING_PREFIX = MOMENTS_PENDING_PREFIX;
/**
 * Deckel je Leitung, damit die Outbox nicht wuchert. Seit 1461 trägt ein
 * wartender Post nur die Speicher-Form (ohne Bytes), ein Eintrag ist klein —
 * darum großzügig (2950d: vorher 20, und der 21. verdrängte still den ältesten).
 * Ist er erreicht, weist `addMomentPending` das NEUE Paket ab.
 */
const PENDING_CAP_PER_ROOM = 200;

export const MOMENTS_EVENT = "aregoland-moments-changed";

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(MOMENTS_EVENT)); } catch { /* noop */ }
}

export function loadMoments(): Moment[] {
  // **Bewusst OHNE Nachhol-Brett** — eine der benannten Ausnahmen von der
  // Lese-Regel aus `0 App Module.md` 0.48 (1409n).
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
    if (!Array.isArray(raw)) return [];
    // 1490bi: the lists are read only when an entry points at one.
    if (!raw.some((m) => typeof m?.recipientsRef === "string")) return raw;
    const table = readRecipientTable();
    return raw.map((m: Moment) => expandMoment(m, table));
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
 * hier nicht wiederfindet, als GELÖSCHT las. Aus dem stillen `catch` wurde damit
 * eine Löschung auf allen Geräten.
 *
 * DIE ZWEITE HÄLFTE DAVON IST SEIT 1445 ZU: ein fehlender Eintrag ist ohne Beleg
 * keine Löschung mehr ({@link momentSyncState}). Die erste steht unverändert —
 * was nicht liegt, wird nicht gemeldet und nicht weitergereicht.
 *
 * Gemessen (1381a): der Fall ist nicht theoretisch. Der Deckel liegt bei ~5 MiB
 * für die ganze App; ein Moment mit einem normalen Foto kostete damals ~155 KB,
 * ein Kurzvideo an der 3-MB-Grenze allein ~4,2 MB — Schluss war bei rund 23–33
 * Momenten mit Foto bzw. beim ersten Video, und der 200er-Deckel unten wurde nie
 * erreicht. SEIT 1461 LIEGEN DIE BYTES NICHT MEHR HIER (`moment-media.ts`), der
 * Eintrag ist klein und der Deckel ist erreichbar geworden. Was an ihm hängt,
 * steht bei {@link MOMENTS_CAP}.
 */
function writeMoments(moments: Moment[]): boolean {
  // Neueste zuerst halten. Der Stempel wird defensiv gelesen: ein Eintrag ohne
  // `createdAt` (Alt-Bestand, fremder App-Stand) darf die Sortierung nicht
  // werfen — sonst bliebe der ganze Schreibvorgang liegen.
  const sorted = [...moments].sort((a, b) => (b?.createdAt ?? "").localeCompare(a?.createdAt ?? ""));
  // HIER WIRD NICHTS MEHR ABGESCHNITTEN (1493). Was über dem Deckel liegt, holt
  // der Umzug gleich ab und legt es in den kalten Bestand; erst DANACH fällt es
  // aus dem warmen Teil. Diese Reihenfolge ist die ganze Reparatur — ein Schnitt
  // an dieser Stelle wäre wieder eine Löschung, und zwar eine, die niemand
  // erfährt.
  const ok = storeFeed(sorted);
  if (ok && sorted.length > MOMENTS_CAP) scheduleMomentDrain();
  return ok;
}

// ── Umzug in den kalten Bestand ──────────────────────────────────────────────

/**
 * EINE Reihe für alles, was den kalten Bestand anfasst. Das ist kein
 * Schönheitsgriff, sondern der Riegel gegen eine Auferstehung: Nimmt der Mensch
 * einen Moment zurück, WÄHREND der Umzug ihn gerade hinüberschreibt, liefe die
 * Löschung ins Leere (im warmen Teil ist er schon weg, im kalten noch nicht da)
 * — und der zurückgezogene Moment stünde danach im Archiv und in der Wolke. In
 * der Reihe kommt die Löschung hinter dem Umzug an und findet ihn.
 *
 * Weist NIE ab: alle Aufrufer sind „abschicken und weiter". Wer wartet, wartet
 * auf das Ende der Reihe, nicht auf ein Ergebnis.
 */
let archiveChain: Promise<void> = Promise.resolve();
function queueArchiveWork(job: () => Promise<void>): Promise<void> {
  // Auch nach einem gescheiterten Vorgänger weiterlaufen — ein Fehler im Umzug
  // darf die Löschung dahinter nicht für immer aufhalten.
  const run = archiveChain.then(job, job);
  archiveChain = run.then(() => { /* still */ }, () => { /* still */ });
  return archiveChain;
}

let drainScheduled = false;
/**
 * Den Umzug anstoßen — gebündelt und AUSSERHALB des laufenden Schreibvorgangs
 * (`setTimeout`, kein Microtask): der Aufrufer von {@link writeMoments} ist noch
 * mitten in seiner Arbeit (spiegeln, melden, versenden), und der Umzug soll ihm
 * nicht dazwischenlaufen. Ein Schwung eingehender Momente löst so EINEN Umzug
 * aus, nicht einen pro Moment.
 */
function scheduleMomentDrain(): void {
  if (drainScheduled) return;
  drainScheduled = true;
  setTimeout(() => { drainScheduled = false; void drainMomentOverflow(); }, 0);
}

/**
 * Was über dem Deckel liegt, in den kalten Bestand umziehen.
 *
 * DIE REIHENFOLGE IST DER GANZE VERTRAG: erst ablegen und BESTÄTIGEN lassen
 * (`archiveMoments` wirft, wenn die Datenbank nicht annimmt), dann aus dem
 * warmen Teil nehmen. Klappt das Ablegen nicht, bleibt der Moment warm liegen —
 * der Feed wird dann größer als der Deckel, und irgendwann lehnt der
 * Schlüssel-Speicher ab. Das ist die gewollte Kette: Wird der Platz wirklich
 * eng, MELDET die App das über den vorhandenen Weg (`momentsStorageFailure` →
 * `StorageFailureNotice`), statt eigenständig aufzuräumen (Aras 940). Ein
 * zweiter Melde-Weg wird dafür nicht gebaut.
 *
 * Weggenommen wird nur, was UNVERÄNDERT dasteht (Id + Stempel): kam zwischen
 * Ablegen und Wegnehmen ein Herz herein, bleibt der Moment warm und der nächste
 * Durchgang legt die neue Fassung ab. Sonst verlöre der Umzug genau die
 * Änderung, für die er nichts kann.
 *
 * Momente, die ihre Bytes noch am Eintrag tragen (Bestand vor 1461, Umzug in den
 * Medien-Speicher noch nicht gelaufen), bleiben absichtlich warm: sie hier
 * abzulegen hieße, ein 4-MB-Video in den kalten Bestand UND in ein Wolke-Objekt
 * zu schreiben. `migrateInlineMomentMedia` holt sie ab, danach nimmt der nächste
 * Durchgang sie mit.
 */
export function drainMomentOverflow(): Promise<void> {
  return queueArchiveWork(async () => {
    for (;;) {
      const all = loadMoments();
      if (all.length <= MOMENTS_CAP) return;
      const keep = fairWarmMomentIds(all, MOMENTS_CAP);
      const sorted = [...all].sort((a, b) => (b?.createdAt ?? "").localeCompare(a?.createdAt ?? ""));
      const leaving = sorted.filter((m) => m?.id && !keep.has(m.id))
        .filter((m) => !m.photo && !m.video)
        .slice(0, MOMENTS_ARCHIVE_BATCH);
      if (leaving.length === 0) return;
      if (!(await moveToArchive(leaving))) return;
      if (loadMoments().length <= MOMENTS_CAP) return;
    }
  });
}

/**
 * 1490bq: which moments stay WARM under the cap — fair across groups, so one
 * loud group does not push a quiet one out (card 0.1.105, „Jede Gruppe zählt
 * für sich"). Max-min shares: the smallest groups keep all they have, the rest
 * of the cap is split evenly among the larger ones, each keeping its NEWEST.
 * What the even split leaves over (rounding) goes to the newest moments not yet
 * kept. Moments without a group (family moments, old ones) count as one group.
 * Nothing leaves the device: the overflow moves to the cold archive, and „Alle
 * Momente" reads both.
 */
export function fairWarmMomentIds(all: readonly Moment[], cap: number): Set<string> {
  const byGroup = new Map<string, Moment[]>();
  for (const m of all) {
    if (!m?.id) continue;
    const key = m.groupId ?? "";
    const list = byGroup.get(key);
    if (list) list.push(m); else byGroup.set(key, [m]);
  }
  const newestFirst = (a: Moment, b: Moment) => (b?.createdAt ?? "").localeCompare(a?.createdAt ?? "");
  const groups = [...byGroup.values()].sort((a, b) => a.length - b.length);
  const keep = new Set<string>();
  let room = cap;
  groups.forEach((list, i) => {
    const share = Math.floor(room / (groups.length - i));
    const take = Math.min(list.length, share);
    for (const m of [...list].sort(newestFirst).slice(0, take)) keep.add(m.id);
    room -= take;
  });
  if (room > 0) {
    for (const m of [...all].sort(newestFirst)) {
      if (room <= 0) break;
      if (!m?.id || keep.has(m.id)) continue;
      keep.add(m.id);
      room--;
    }
  }
  return keep;
}

/**
 * Lay moments into the cold archive, then take them out of the warm feed — the
 * order is the whole contract (see {@link drainMomentOverflow}). Only what
 * stands UNCHANGED (id + stamp) is taken out. `false`: nothing moved.
 * Runs inside the archive queue.
 */
async function moveToArchive(leaving: readonly Moment[]): Promise<boolean> {
  await archiveMoments(leaving);
  // Frisch lesen: zwischen Ablegen und Wegnehmen liegt ein `await`, und in
  // dieser Zeit kann jeder Weg in den Feed geschrieben haben.
  const before = loadMoments();
  const moved = new Map(leaving.map((m) => [m.id, m.updatedAt ?? ""]));
  const next = before.filter((m) => !(moved.has(m?.id) && moved.get(m.id) === (m.updatedAt ?? "")));
  if (next.length === before.length) return false;
  if (!storeFeed(next)) return false;
  notify();
  return true;
}

/**
 * 1490bq: the cleanup rule moves a moment whose original went to the own cloud
 * into the cold archive (card 11.8). Same queue and same order as the drain.
 */
export function archiveWarmMoments(ids: readonly string[]): Promise<void> {
  const wanted = new Set(ids.filter(Boolean));
  if (!wanted.size) return Promise.resolve();
  return queueArchiveWork(async () => {
    const leaving = loadMoments().filter((m) => wanted.has(m?.id) && !m.photo && !m.video);
    if (leaving.length) await moveToArchive(leaving);
  });
}

/**
 * Momente aus dem kalten Bestand nehmen — Eintrag und Bytes.
 *
 * Nur für Wege, die ihre Berechtigung schon geprüft haben (eigener Rückzug,
 * angenommener Fern-Rückzug, Gruppen-Austritt). Der kalte Bestand ist kein
 * Freibrief: was hier verschwindet, verschwindet endgültig.
 */
function forgetArchivedMoments(ids: readonly string[]): Promise<void> {
  const clean = ids.filter((id): id is string => !!id);
  if (!clean.length) return Promise.resolve();
  return queueArchiveWork(async () => {
    // Der Blick auf die Bytes darf die LÖSCHUNG nicht aufhalten: geht das Lesen
    // schief, wird trotzdem entfernt und die Bytes holt der Aufräum-Lauf. Anders
    // herum bliebe ein zurückgezogener Moment liegen, weil ein Nebenschritt
    // gestolpert ist.
    const found = await Promise.all(clean.map((id) => readArchivedMoment(id).catch(() => null)));
    await deleteArchivedMoments(clean);
    // Erst NACH dem gelungenen Löschen: sonst wäre das Bild weg und der Eintrag
    // stünde noch da (**R6** verlangt Wegräumen, nicht Ausräumen).
    dropMomentMedia(found.map((m) => m?.mediaId));
  });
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
export type MomentBlocked = "gone" | "storage" | "empty" | "nosmall";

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
  // `mediaId` fällt hier MIT heraus — sonst zeigte die leere Stelle weiter auf
  // ein Foto und die Anzeige holte es brav aus dem Medien-Speicher. Die BYTES
  // wegzuwerfen ist bewusst nicht Sache dieser Stelle: sie ist rein und läuft
  // auch in Zweigen, deren Schreibvorgang danach noch scheitern kann — dann
  // stünde der Moment unverändert da und sein Bild wäre trotzdem weg. Sie fallen
  // dort, wo der neue Stand WIRKLICH liegt ({@link markMomentRemoved}), und was
  // dabei durchrutscht, holt der Aufräum-Lauf.
  const {
    photo: _photo, video: _video, mediaId: _mediaId, mediaKind: _mediaKind, mediaWaiting: _waiting,
    hearts: _hearts, comments: _comments, ...rest
  } = moment;
  return { ...rest, text: "" };
}

/** 1490af: a medium that lies here waits for nothing any more. */
function settleMediaWaiting(moment: Moment): Moment {
  // 1490be: the small version is not the medium the moment waits for.
  if (!moment.mediaWaiting || !momentHasMedia(moment) || moment.mediaSmall) return moment;
  const { mediaWaiting: _settled, ...rest } = moment;
  return rest;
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
 * unter dem Knopf (`0 App Module.md` 0.1.56) und lässt das Blatt offen, damit der
 * Entwurf nicht mit verloren geht.
 *
 * Asynchron seit 1461: die Bytes gehen ZUERST in den Medien-Speicher, erst dann
 * wird der (kleine) Eintrag abgelegt. Der zurückgegebene Moment ist die
 * SPEICHER-Form — wer ihn versenden will, hängt die Bytes vorher wieder an
 * ({@link inlineMomentMedia}).
 */
export async function addOwnMoment(input: {
  authorDeviceId: string;
  authorName: ShareableName;
  text: string;
  photo?: string;
  video?: string;
  recipients: { deviceId: string; name: ShareableName }[];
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
  /**
   * 1490be: „Bleibt klein" — the original is not kept anywhere, only the small
   * version (asked „Original löschen?" in the sheet before). The person's own
   * decision, not ours.
   */
  keepSmall?: boolean;
  /**
   * 1490bu: „Ort mitschicken" — the photo's place, given only when the person switched it on.
   * 3444: never for a child account, and rounded to 3 places (`outgoingPlace`).
   */
  place?: { lat: number; lon: number };
  /** 1490bv: „Stichwörter mitgeben" — the moment's own tags, given only when the person chose to. */
  tags?: readonly string[];
}): Promise<MomentAction<Moment>> {
  const now = new Date().toISOString();
  // 1490be: the small version, made at once from the original — it goes to every member first.
  const mediaUrl = input.photo ?? input.video;
  const mediaKind: MomentMediaKind | null = input.video ? "video" : input.photo ? "photo" : null;
  const small = mediaUrl && mediaKind ? await makeMomentSmall(mediaUrl, mediaKind) : null;
  // Without a small version there is nothing to keep small — the original stays, and the sheet says so.
  if (input.keepSmall && mediaUrl && !small) return { blocked: "nosmall" };
  const draft: Moment = {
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
    ...(outgoingPlace(input.place) ? { place: outgoingPlace(input.place)! } : {}),
    ...(wireTags(input.tags) ? { tags: wireTags(input.tags)! } : {}),
    createdAt: now,
    updatedAt: now,
    recipients: input.recipients,
  };
  // 1490be: „Bleibt klein": what is stored and sent is the small version — the original goes nowhere.
  if (input.keepSmall && small && mediaKind) {
    delete draft.photo;
    delete draft.video;
    // An image either way — for a video its still frame; the entry keeps the chosen kind below.
    draft.photo = small;
    draft.keepsSmall = true;
  }
  // ERST die Bytes in den Medien-Speicher, dann der kleine Eintrag (1461). Diese
  // Reihenfolge ist der ganze Gewinn: was hier in den `localStorage` geht, ist
  // ein paar hundert Zeichen groß statt einer Viertelmillion. Klappt das Ablegen
  // nicht, bleiben die Bytes am Moment und der Schreibvorgang unten sagt ehrlich
  // `storage`, wenn er sie nicht mehr unterbringt — nie ein Eintrag, der auf ein
  // Medium zeigt, das es nicht gibt.
  const stored = await externalizeMomentMedia(draft, draft.keepsSmall ? undefined : small ?? undefined);
  // The kind is the one the person chose (a video kept small is a still frame of it).
  const moment: Moment = stored.mediaId && draft.keepsSmall && mediaKind
    ? { ...stored, mediaKind, mediaSmall: true }
    : stored;
  // Erst schreiben, dann alles Weitere. Weder die Anzeige noch der Geräte-Abgleich
  // dürfen von einem Moment ausgehen, den es hier nicht gibt: `mirrorMoment` legt
  // einen Historien-Eintrag an, und der wird beim nächsten Delta zur LÖSCH-
  // Anweisung, wenn der Eintrag hier fehlt (1381, nachgestellt).
  if (!writeMoments([moment, ...loadMoments()])) {
    // Der Eintrag liegt nicht — also darf auch sein Medium nicht liegenbleiben.
    // Sonst wüchse bei jedem gescheiterten Versuch der Medien-Speicher, ohne dass
    // je ein Moment darauf zeigt.
    dropMomentMedia([moment.mediaId]);
    return { blocked: "storage" };
  }
  notify();
  // Geräte-Abgleich (1060): der eigene Moment gehört auf ALLE meine Geräte.
  // Die Empfänger-Runde deckt das NICHT ab — sie enthält andere Menschen.
  // `draft` trägt die Bytes noch: der Spiegel braucht sie nicht erst aus dem
  // Medien-Speicher zurückzulesen.
  mirrorMoment(moment, true, draft);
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
  // 2912w: tolerant of a stored comment without `createdAt` (older poisoned data).
  return Array.from(map.values()).sort((x, y) => String(x.createdAt ?? "").localeCompare(String(y.createdAt ?? "")));
}

// 2912w: limits for what a remote circle member can place in one moment. The
// own input caps comments far lower; these only stop a single packet from
// filling the key store or breaking every later merge.
const MAX_REMOTE_COMMENT_CHARS = 4000;
const MAX_REMOTE_NAME_CHARS = 200;
const MAX_COMMENTS_PER_MOMENT = 500;
const MAX_HEARTS_PER_MOMENT = 1000;
const MAX_REMOTE_MOMENT_CHARS = 20000;
const MAX_REMOTE_RECIPIENTS = 2000;

function isWireIso(v: unknown): v is string {
  return typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v));
}

function isWireName(v: unknown): boolean {
  return typeof v === "string" && v.length <= MAX_REMOTE_NAME_CHARS;
}

// ── Form-Schranke für alles, was von außen kommt (2950d) ─────────────────────
//
// Die Wire-Typen filtern zur Laufzeit nichts: `p2p-manager` reicht das geparste
// Objekt roh durch. Ein Herz ohne Stempel, ein Kommentar mit einer Zahl als
// Text oder ein Moment mit 50 MB „Text" lag bis dahin genau so im Feed — und
// der erste `localeCompare` auf einem fehlenden `createdAt` warf beim Sortieren.

/** Text eines Moments — das Eingabefeld deckelt bei 1 000, hier mit Luft. */
const MOMENT_TEXT_MAX = 5_000;
/** Text eines Kommentars — das Eingabefeld deckelt bei 500. */
const MOMENT_COMMENT_MAX = 2_000;
/** Empfänger eines Moments — eine Gruppe, nie ein Verteiler. */
const MOMENT_RECIPIENTS_MAX = 500;
/** Herzen/Kommentare, die EIN Paket mitbringen darf. */
const MOMENT_REACTIONS_MAX = 1_000;
/** Kennungen und Namen auf dem Draht. */
const MOMENT_WIRE_ID_MAX = 200;

function isWireStamp(v: unknown): v is string {
  return typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v));
}

function isWireId(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= MOMENT_WIRE_ID_MAX;
}

function isWireMedia(v: unknown, kind: "image" | "video"): boolean {
  // No size limit on a moment's medium (1490l) — only its form is checked.
  return typeof v === "string" && v.startsWith(`data:${kind}/`);
}

/** Ein Herz in Form — oder `null`. */
function cleanHeart(raw: unknown): MomentHeart | null {
  const h = raw as Partial<MomentHeart> | null;
  if (!h || typeof h !== "object" || !isWireId(h.deviceId) || !isWireStamp(h.at)) return null;
  if (h.on !== undefined && typeof h.on !== "boolean") return null;
  return { deviceId: h.deviceId, name: wireName(h.name), at: h.at, ...(h.on === false ? { on: false } : {}) };
}

/** Ein Kommentar in Form — oder `null`. */
function cleanComment(raw: unknown): MomentComment | null {
  const c = raw as Partial<MomentComment> | null;
  if (!c || typeof c !== "object" || !isWireId(c.id) || !isWireId(c.authorDeviceId)) return null;
  if (typeof c.text !== "string" || !c.text.trim() || c.text.length > MOMENT_COMMENT_MAX) return null;
  if (!isWireStamp(c.createdAt)) return null;
  return { id: c.id, authorDeviceId: c.authorDeviceId, authorName: wireName(c.authorName), text: c.text, createdAt: c.createdAt };
}

/** Eine mitgereiste Liste säubern: Unförmiges fällt, der Rest bleibt. */
function cleanList<T>(raw: unknown, clean: (x: unknown) => T | null): T[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: T[] = [];
  for (const x of raw.slice(0, MOMENT_REACTIONS_MAX)) {
    const c = clean(x);
    if (c) out.push(c);
  }
  return out;
}

/**
 * Darf `deviceId` an diesem Moment reagieren oder kommentieren? Der Autor, ein
 * Empfänger — beides konto-gebunden — oder ein Mitglied der BEGLAUBIGTEN Gruppe
 * des Moments (2950d). Bis dahin nahm jeder bewiesene Absender ein Herz an
 * jedem Moment an, dessen Kennung er kannte; die Bindung galt nur „Herz gehört
 * dem Absender", nicht „Absender gehört zum Moment".
 */
function mayReactOn(moment: Moment, deviceId: string): boolean {
  const same = (id: unknown) => typeof id === "string" && (id === deviceId || isSenderAccountProven(id, deviceId));
  if (same(moment.authorDeviceId)) return true;
  if (isOwnAccountDevice(deviceId)) return true;
  if ((moment.recipients ?? []).some((r) => same(r?.deviceId))) return true;
  if (moment.groupId && moment.groupIdVetted) {
    return loadGroupMembers(moment.groupId).some((m) => same(m.deviceId));
  }
  return false;
}

/**
 * Nur die Herzen und Kommentare, die dem Absender selbst gehören (1382) — mit
 * derselben Bindung wie `applyMomentReaction`/`applyMomentComment`. Nicht für
 * `applySyncedMoment`: dort spricht mein eigenes Gerät, der volle Stand gilt.
 */
function keepSenderOwnReactions(m: Moment, transportPeerId: string | null | undefined): Moment {
  const out: Moment = { ...m };
  if (Array.isArray(m.hearts)) {
    out.hearts = m.hearts
      .filter((h) => typeof h?.deviceId === "string" && isWireName(h.name) && isWireIso(h.at) && isSenderAccountProven(h.deviceId, transportPeerId))
      .slice(0, MAX_HEARTS_PER_MOMENT);
  } else {
    delete out.hearts;
  }
  if (Array.isArray(m.comments)) {
    // 2912w: same shape gate as a single `moment_comment` packet.
    out.comments = m.comments
      .filter(
        (c) => typeof c?.id === "string" && c.id.length <= 200
          && typeof c.text === "string" && c.text.length <= MAX_REMOTE_COMMENT_CHARS
          && isWireName(c.authorName) && isWireIso(c.createdAt)
          && typeof c.authorDeviceId === "string" && isSenderAccountProven(c.authorDeviceId, transportPeerId),
      )
      .slice(0, MAX_COMMENTS_PER_MOMENT);
  } else {
    delete out.comments;
  }
  return out;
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
 * die ausschließlich `markMomentRemoved` setzt) — und `mediaId`/`mediaKind`, die
 * Verweise in MEINEN Medien-Speicher (1461). Eine fremde Medien-Kennung zeigt hier
 * bestenfalls ins Leere und schlimmstenfalls auf ein Medium, das jemand anders
 * gewählt hat; die Bytes reisen als `photo`/`video` und bekommen beim Ablegen eine
 * eigene, frische Kennung (`externalizeMomentMedia`).
 *
 * Der Geräte-Verteiler hat bewusst eine ANDERE Regel: von dort kommen nur meine
 * eigenen Geräte, und dorthin gehören diese drei Felder sehr wohl — die Zeile beim
 * Verfasser soll auf allen meinen Geräten stehen. Siehe `applySyncedMoment`.
 */
/** 1490bu: a place in its one form — two finite degrees in range, rounded to 5 places — or null. */
function wirePlace(p: unknown): { lat: number; lon: number } | null {
  const v = p as { lat?: unknown; lon?: unknown } | null | undefined;
  if (!v || typeof v.lat !== "number" || typeof v.lon !== "number") return null;
  if (!Number.isFinite(v.lat) || !Number.isFinite(v.lon) || Math.abs(v.lat) > 90 || Math.abs(v.lon) > 180) return null;
  return { lat: Math.round(v.lat * 1e5) / 1e5, lon: Math.round(v.lon * 1e5) / 1e5 };
}

/**
 * 3444: the place my own moment carries — none for a child account (DSA Art. 28(1),
 * GDPR Art. 25(2): a child's photo place is often home or school), whatever the sheet
 * or a stored default says; for everyone else rounded to 3 places (≈ 100 m).
 */
function outgoingPlace(p: unknown): { lat: number; lon: number } | null {
  if (isChildAccount()) return null;
  const v = wirePlace(p);
  return v ? sendablePlace(v) : null;
}

/** 1490bv: tags in their one form — up to 20 distinct non-empty words of up to 60 characters — or null. */
function wireTags(t: unknown): string[] | null {
  if (!Array.isArray(t)) return null;
  const out: string[] = [];
  for (const x of t) {
    if (typeof x !== "string") continue;
    const w = x.replace(/\s+/g, " ").trim().slice(0, 60);
    if (w && !out.some((o) => o.toLocaleLowerCase() === w.toLocaleLowerCase())) out.push(w);
    if (out.length >= 20) break;
  }
  return out.length ? out : null;
}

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
  // 1490be: the author's „Bleibt klein" — only the flag, in its one form.
  if (incoming.keepsSmall === true) wire.keepsSmall = true;
  // 1490bu: the place the author chose to send — only in its one form, two numbers in range.
  const place = wirePlace(incoming.place);
  if (place) wire.place = place;
  // 1490bv: tags someone sent along — only with „Von anderen annehmen", and only in their one form.
  const tags = loadTakeTags() ? wireTags(incoming.tags) : null;
  if (tags) wire.tags = tags;
  // Medien nur als DataURL der passenden Art (2950d; ohne Größengrenze, 1490l)
  // — die Prüfung, ob das ganze Paket dann noch angenommen wird, steht in
  // `applyReceivedMoment`.
  if (incoming.photo !== undefined) wire.photo = incoming.photo;
  if (incoming.video !== undefined) wire.video = incoming.video;
  // Sammel-Felder: sie reisen mit einem Re-Fanout und werden unten VEREINIGT.
  // Wer sie geschrieben hat, prüft diese Tür nicht — das ist eine eigene Frage
  // und älter als 11.27 (eigenes Deckblatt). Ihre FORM schon (2950d): was nicht
  // die Gestalt eines Herzens/Kommentars hat, fällt hier heraus.
  const hearts = cleanList(incoming.hearts, cleanHeart);
  if (hearts) wire.hearts = hearts;
  const comments = cleanList(incoming.comments, cleanComment);
  if (comments) wire.comments = comments;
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
    (m) => m.deviceId === bare.authorDeviceId || isSenderAccountProven(m.deviceId, bare.authorDeviceId),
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
/**
 * 1758l: DOES THIS DEVICE ALREADY HOLD THE STATE THE PACKET CARRIES — or a newer
 * one? The receipt question for a packet `apply…` did not change: a duplicate or
 * an older state is filed (the id lies here), a rejected one is not.
 */
export function isMomentCovered(incoming: { id?: unknown; updatedAt?: unknown }): boolean {
  const at = typeof incoming?.updatedAt === "string" ? incoming.updatedAt : "";
  return loadMoments().some((m) => m.id === incoming?.id && (m.updatedAt ?? "") >= at);
}

/**
 * 1490af: the person said „laden" for a waiting medium. Marks it asked — the
 * next head for this moment is taken in whatever its size — and reports
 * whether the mark lies. Local to this device: it is not mirrored, or every
 * own device would fetch the same bytes.
 */
export function askMomentMedia(momentId: string): boolean {
  const all = loadMoments();
  const idx = all.findIndex((m) => m.id === momentId);
  const waiting = idx >= 0 ? all[idx].mediaWaiting : undefined;
  if (!waiting) return false;
  if (waiting.asked) return true;
  all[idx] = { ...all[idx], mediaWaiting: { ...waiting, asked: true } };
  if (!writeMoments(all)) return false;
  notify();
  return true;
}

/**
 * 1490be: „Original immer holen" asks by itself — marked `autoAsk`, not `asked`:
 * the original then still passes this device's value and the mobile-data rule.
 */
export function autoAskMomentMedia(momentId: string): boolean {
  const all = loadMoments();
  const idx = all.findIndex((m) => m.id === momentId);
  const waiting = idx >= 0 ? all[idx].mediaWaiting : undefined;
  if (!waiting || waiting.cause !== "small") return false;
  if (waiting.asked || waiting.autoAsk) return true;
  all[idx] = { ...all[idx], mediaWaiting: { ...waiting, autoAsk: true } };
  if (!writeMoments(all)) return false;
  notify();
  return true;
}

/** 1490af: was this moment's medium asked for on this device? (the receive bound reads it) */
export function isMomentMediaAsked(momentId: string): boolean {
  return !!loadMoments().find((m) => m.id === momentId)?.mediaWaiting?.asked;
}

/** 1490af: the moments whose medium waits on this peer device. */
export function momentsWaitingOn(peerDeviceId: string): Moment[] {
  return loadMoments().filter((m) => m.mediaWaiting?.peer === peerDeviceId && (!momentHasMedia(m) || !!m.mediaSmall));
}

export async function applyReceivedMoment(
  incoming: Moment,
  transportPeerId: string | null | undefined,
  /** 1490af: the head's medium was not taken in — the moment is filed without it. */
  held?: { kind: MomentMediaKind; bytes: number; cause: MomentMediaHoldCause },
  /**
   * 1490be: the medium that came is the SMALL version (a JPEG in `photo`); `kind`
   * is what the moment really holds, `originalBytes` how big the original is
   * (0 = there is none).
   */
  small?: { kind: MomentMediaKind; originalBytes: number },
): Promise<boolean> {
  if (!incoming || typeof incoming.id !== "string" || !incoming.id) return false;
  if (typeof incoming.authorDeviceId !== "string" || typeof incoming.text !== "string") return false;
  if (!Array.isArray(incoming.recipients)) return false;
  // 2912w: size caps at the door — one packet must not fill the key store.
  if (incoming.text.length > MAX_REMOTE_MOMENT_CHARS || incoming.recipients.length > MAX_REMOTE_RECIPIENTS) return false;
  if (incoming.authorName !== undefined && !isWireName(incoming.authorName)) return false;
  if (!isSenderAccountProven(incoming.authorDeviceId, transportPeerId)) return false;
  // 2950d: Form und Deckel, bevor irgendetwas abgelegt wird — Text, Stempel,
  // Empfänger-Liste und Medium. Was darüber liegt, kommt aus keiner App.
  if (!isWireId(incoming.id) || !isWireId(incoming.authorDeviceId)) return false;
  if (incoming.text.length > MOMENT_TEXT_MAX) return false;
  if (!isWireStamp(incoming.createdAt) || !isWireStamp(incoming.updatedAt)) return false;
  if (incoming.recipients.length > MOMENT_RECIPIENTS_MAX) return false;
  if (!incoming.recipients.every((r) => r && typeof r === "object" && isWireId(r.deviceId))) return false;
  if (incoming.photo !== undefined && !isWireMedia(incoming.photo, "image")) return false;
  if (incoming.video !== undefined && !isWireMedia(incoming.video, "video")) return false;
  // 2950d: nur, was an MICH gerichtet ist. Ein Moment, in dessen Empfänger-Liste
  // ich nicht stehe, wurde in keiner Gruppe je angezeigt — er lag nur, für immer,
  // und löste dabei jedes Mal „Neuer Moment" aus.
  if (!incoming.recipients.some((r) => isOwnAccountDevice(r.deviceId))) return false;
  // 2950d: ein von der Moderation entfernter Moment kommt nicht zurück — auch
  // nicht über einen späten Post aus der Outbox des Autors.
  if (isMomentTombstoned(incoming.id, incoming.authorDeviceId)) return false;
  // ERST durch die Positiv-Liste, dann alles Weitere: alles, was nur ich setzen
  // darf, ist ab hier garantiert nicht mehr am Objekt.
  let vetted = vetClaimedGroupId(momentFromWire(incoming));
  // 2950d: und nur von jemandem, den ich kenne — einem Kontakt (oder einem Gerät
  // von ihm) oder einem Mitglied einer meiner Gruppen. Sonst stünde der Moment
  // eines Fremden im Speicher, den keine Gruppe je zeigt.
  // Group word only from a roster an owner I know vouches for (2950e), as at the wall.
  const myId = loadIdentity()?.deviceId ?? "";
  if (!vetted.groupIdVetted && isUnknownSender(vetted.authorDeviceId)
    && !isVouchedGroupCoMember(vetted.authorDeviceId, { isMine: (id) => id === myId || !!ownIdentityForDevice(id), isKnown: (id) => !isUnknownSender(id) })) {
    return false;
  }
  // Die Moderations-Liste ist die Aussage des AUTORS über seinen eigenen Beitrag
  // (11.27) — sie wird nicht umgeschrieben, nur auf Form und Deckel gebracht. Sie
  // gilt, weil das Paket oben an den Autor gebunden wurde; ein Dritter kann keinen
  // Moment in seinem Namen zustellen.
  const sanitizedModerators = sanitizeModerators(vetted.moderators);
  if (sanitizedModerators) vetted.moderators = sanitizedModerators;
  else delete vetted.moderators;
  // Herzen und Kommentare im Paket: nur die des Absenders selbst (1382). Das
  // Paket ist seine Aussage über SICH — über einen Dritten sagt es nichts. Ohne
  // das stand unter Carlas Namen ein Kommentar, den Bob geschrieben hatte.
  // Carlas echtes Herz kommt auf eigenem, gebundenem Weg (`moment_react` an
  // Autor UND Empfänger, `applyMomentReaction`); die Kopie hier wäre eine
  // zweite, unbeweisbare Ausfertigung davon. Gebunden wird über das KONTO wie
  // beim einzelnen Paket — das Herz vom Zweitgerät des Autors bleibt. Gefiltert
  // wird nur, was NEU kommt: was hier schon liegt, bleibt unten in der Union.
  vetted = keepSenderOwnReactions(vetted, transportPeerId);
  // 1490af: a held medium is announced at the moment — with the device to ask.
  if (held && !vetted.photo && !vetted.video && transportPeerId) {
    vetted.mediaWaiting = { kind: held.kind, bytes: held.bytes, cause: held.cause, peer: transportPeerId };
  }
  // 1490af: the bytes a person asked for come with the SAME stamp as the moment
  // that waits for them — the stamp check below would turn them away.
  // Read before the bytes move to the media store (below): after that the
  // packet carries a `mediaId` instead.
  const bringsMedia = !!(vetted.photo || vetted.video);
  // 1490be: the small version came — the original waits at the sender, unless there is none.
  if (small && bringsMedia) {
    vetted.mediaSmall = true;
    if (!vetted.keepsSmall && transportPeerId) {
      vetted.mediaWaiting = { kind: small.kind, bytes: small.originalBytes, cause: "small", peer: transportPeerId };
    }
  }
  // A waiting medium is filled by bytes with the same stamp: the asked ones
  // (1490af), and the original after the small version (1490be). Never by
  // another small version — that is a duplicate.
  const fills = (stored: Moment | undefined) =>
    bringsMedia && !small && !!stored?.mediaWaiting && (!momentHasMedia(stored) || !!stored.mediaSmall)
    && (stored.updatedAt ?? "") === (vetted.updatedAt ?? "");
  // ERST prüfen, ob das Paket überhaupt neu ist, DANN die Bytes ablegen (1461).
  // Andersherum wäre jede Doppel-Zustellung ein Medium ohne Moment: ein Post
  // erreicht mich über den Fan-out des Autors und noch einmal aus seiner Outbox,
  // beide mit derselben Id. Der Nachzügler fiele hier aus der Entdopplung, hätte
  // seine Bytes aber schon abgelegt — und auf die zeigte dann nie ein Moment.
  // Gleiche Reihenfolge wie im Chat-Spiegel.
  const seen = loadMoments().find((m) => m.id === vetted.id);
  // 1490be: the original „Original immer holen" asked for was held after all (value,
  // mobile data) — the ask falls back to the person, so „Original nachfragen" stands again.
  if (held && seen?.mediaSmall && seen.mediaWaiting?.autoAsk) {
    const { autoAsk: _auto, ...rest } = seen.mediaWaiting;
    void _auto;
    mutateMoment(seen.id, (m) => ({ ...m, mediaWaiting: rest }));
  }
  if (seen && (seen.updatedAt ?? "") >= (vetted.updatedAt ?? "") && !fills(seen)) return false;
  // 1490be: the original replaces the small version — which stays on as its preview.
  const keptSmall = seen && fills(seen) && seen.mediaSmall && seen.mediaId
    ? await getMomentMedia(seen.mediaId).then((m) => m?.dataUrl || undefined, () => undefined)
    : undefined;
  // Frische Kennung: die des Absenders gilt bei IHM, nicht hier.
  vetted = await externalizeMomentMedia(vetted, keptSmall);
  // 1490be: a small version is an image; the moment keeps the kind it really is.
  if (small && vetted.mediaId) vetted.mediaKind = small.kind;
  // Der Bestand wird NACH dem `await` gelesen: dazwischen kann ein anderes Paket
  // eingetroffen sein, und ein Stand von vorher schriebe dessen Eintrag wieder
  // weg. Die LWW-Prüfung von oben läuft darum hier noch einmal — jetzt gegen den
  // Stand, in den wirklich geschrieben wird.
  const all = loadMoments();
  const idx = all.findIndex((m) => m.id === vetted.id);
  let stored: Moment;
  // Das Medium des bisherigen Stands — es fällt erst, wenn der neue WIRKLICH
  // liegt (2950d). Vorher fiel es hier, vor dem Schreiben: scheiterte das, stand
  // der alte Moment unverändert da und zeigte auf ein Bild, das es nicht mehr gab.
  let replacedMedia: string | undefined;
  if (idx >= 0) {
    if ((all[idx].updatedAt ?? "") >= (vetted.updatedAt ?? "") && !fills(all[idx])) {
      dropMomentMedia([vetted.mediaId]);
      return false;
    }
    // Das ersetzte Medium fällt: der neue Stand trägt seine eigene Kennung, auf
    // die alte zeigt gleich nichts mehr.
    replacedMedia = all[idx].mediaId;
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
    // 1490af: a newer stand whose medium was held does not take away the
    // medium that already lies here — it keeps pointing at it.
    if (stored.mediaWaiting && !stored.mediaId && all[idx].mediaId) {
      stored = { ...stored, mediaId: all[idx].mediaId, ...(all[idx].mediaKind ? { mediaKind: all[idx].mediaKind } : {}) };
      replacedMedia = undefined;
    }
    stored = settleMediaWaiting(keepRemovedEmpty(stored));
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
  if (!writeMoments(all)) {
    // Nichts liegt — also darf auch das eben abgelegte Medium nicht liegen
    // bleiben. Ohne das füllte jedes abgewiesene Paket den Medien-Speicher.
    dropMomentMedia([vetted.mediaId]);
    return false;
  }
  // Der Moment liegt — aber vielleicht ohne sein Medium: trägt er die
  // Entfernungs-Zeile, hat `keepRemovedEmpty` den Verweis herausgenommen. Dann
  // zeigt auf die eben abgelegten Bytes nichts mehr.
  if (vetted.mediaId && stored.mediaId !== vetted.mediaId) dropMomentMedia([vetted.mediaId]);
  if (replacedMedia && replacedMedia !== stored.mediaId) dropMomentMedia([replacedMedia]);
  notify();
  // Auch ein FREMDER Moment wird an meine anderen Geräte weitergereicht: der
  // Absender kennt meine Zweitgeräte nur, soweit meine Geräte-Liste bei ihm
  // angekommen ist — und ein gerade offline gewesenes eigenes Gerät bekommt ihn
  // so beim nächsten Treffen (LWW, doppelte Zustellung ist ein No-Op).
  // Die Bytes stecken noch im Paket — kein Rückweg über den Medien-Speicher nötig.
  mirrorMoment(stored, true, incoming);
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
  me: { deviceId: string; name: ShareableName },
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
  // 2950d: Form — ein Herz ohne gültigen Stempel oder ohne An/Aus ist keins.
  const heart = cleanHeart({ deviceId: msg.deviceId, name: msg.name, at: msg.at, on: msg.on });
  if (!heart || typeof msg.on !== "boolean") return false;
  if (!isSenderAccountProven(msg.deviceId, transportPeerId)) return false;
  // 2950d: und nur von jemandem, der zu DIESEM Moment gehört.
  const stored = loadMoments().find((m) => m.id === msg.momentId);
  if (stored && !mayReactOn(stored, msg.deviceId)) return false;
  return mutateMoment(msg.momentId, (m) => ({
    ...m,
    // Union-LWW pro Person — ein stale Paket (älterer Stempel) verliert.
    hearts: unionHearts(m.hearts, [{ ...heart, on: msg.on }]),
  })) === null;
}

/**
 * Ein Herz für einen Moment, der nur noch im KALTEN Bestand liegt (2950d).
 * `mutateMoment` kennt nur den warmen Feed — ein Herz an einem älteren Moment
 * lief dort auf „gone", ging zurück in die Outbox des Absenders und kam nie an.
 * Dieselben Schranken wie im warmen Feed; der Stempel wächst, damit die
 * Sicherung die geänderte Fassung neu ablegt.
 */
export function applyArchivedMomentReaction(msg: MomentReactMessage, transportPeerId: string | null | undefined): Promise<boolean> {
  if (!msg || typeof msg.momentId !== "string" || typeof msg.deviceId !== "string" || typeof msg.on !== "boolean") return Promise.resolve(false);
  const heart = cleanHeart({ deviceId: msg.deviceId, name: msg.name, at: msg.at, on: msg.on });
  if (!heart || !isSenderAccountProven(msg.deviceId, transportPeerId)) return Promise.resolve(false);
  return mutateArchivedMoment(msg.momentId, msg.deviceId, (m) => ({
    ...m,
    hearts: unionHearts(m.hearts, [{ ...heart, on: msg.on }]),
  }));
}

/**
 * Einen Moment im kalten Bestand ändern — in der Reihe des Archivs, damit kein
 * Umzug und kein Rückzug dazwischenläuft. `true` = die Änderung liegt (oder war
 * schon da).
 */
function mutateArchivedMoment(momentId: string, actor: string, mutate: (m: Moment) => Moment): Promise<boolean> {
  let done = false;
  return queueArchiveWork(async () => {
    const stored = await readArchivedMoment(momentId);
    if (!stored || stored.removedBy || !mayReactOn(stored, actor)) return;
    const next = mutate(stored);
    if (JSON.stringify(next.hearts) === JSON.stringify(stored.hearts)
      && JSON.stringify(next.comments) === JSON.stringify(stored.comments)) { done = true; return; }
    await archiveMoments([{ ...next, updatedAt: stampAfter(stored.updatedAt) }]);
    done = true;
  }).then(() => done, () => false);
}

/**
 * 1490bc: the window „Alle Momente" opens moments that lie only in the COLD
 * archive. A heart or comment there goes into that archived copy through the
 * archive's own queue, then out like any other — the same wire message as the
 * warm path. `blocked: "gone"` = the moment is not in the archive (any more) or
 * no longer accepts it (removed by the group).
 */
export async function setOwnArchivedMomentHeart(
  momentId: string,
  me: { deviceId: string; name: ShareableName },
  on: boolean,
): Promise<MomentAction<MomentReactMessage>> {
  const at = new Date().toISOString();
  const ok = await mutateArchivedMoment(momentId, me.deviceId, (m) => ({
    ...m,
    hearts: unionHearts(m.hearts, [{ deviceId: me.deviceId, name: me.name, at, on }]),
  }));
  if (!ok) return { blocked: "gone" };
  return { done: { _t: "moment_react", momentId, deviceId: me.deviceId, name: me.name, on, at } };
}

/** 1490bc: an own comment on an archived moment — see {@link setOwnArchivedMomentHeart}. */
export async function addOwnArchivedMomentComment(
  momentId: string,
  me: { deviceId: string; name: ShareableName },
  text: string,
): Promise<MomentAction<MomentCommentMessage>> {
  const trimmed = text.trim();
  if (!trimmed) return { blocked: "empty" };
  const comment: MomentComment = {
    id: newMomentId().replace("moment-", "comment-"),
    authorDeviceId: me.deviceId,
    authorName: me.name,
    text: trimmed,
    createdAt: new Date().toISOString(),
  };
  const ok = await mutateArchivedMoment(momentId, me.deviceId, (m) => ({ ...m, comments: unionComments(m.comments, [comment]) }));
  if (!ok) return { blocked: "gone" };
  return { done: { _t: "moment_comment", momentId, comment } };
}

/**
 * 1490bc: take an archived moment away on this account — the own withdrawal or
 * the founder's removal of a moment that lies only in the cold archive. Like
 * {@link removeMomentLocal}: the copy, its medium, and the delete note to my
 * other devices; `false` = it was not in the archive.
 */
export function removeArchivedMomentLocal(momentId: string): Promise<boolean> {
  let done = false;
  return queueArchiveWork(async () => {
    const stored = await readArchivedMoment(momentId);
    if (!stored) return;
    await deleteArchivedMoments([momentId]);
    dropMomentMedia([stored.mediaId]);
    if (!applyingSynced) syncRemove(POT_MOMENT, momentId);
    done = true;
  }).then(() => done, () => false);
}

/** 1490bc: the archived copy as it lies now (after a heart or comment), or `null`. */
export function readArchivedMomentNow(momentId: string): Promise<Moment | null> {
  return readArchivedMoment(momentId).then((m) => m ?? null, () => null);
}

/** Eigenen Kommentar anlegen — liefert die Wire-Nachricht für den Fanout. */
export function addOwnMomentComment(
  momentId: string,
  me: { deviceId: string; name: ShareableName },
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
  // 2950d: Form — Kennung, Autor, Text unter dem Deckel, gültiger Stempel.
  const comment = cleanComment(msg.comment);
  if (!comment) return false;
  if (!isSenderAccountProven(comment.authorDeviceId, transportPeerId)) return false;
  // 2950d: und nur von jemandem, der zu DIESEM Moment gehört.
  const stored = loadMoments().find((m) => m.id === msg.momentId);
  if (stored && !mayReactOn(stored, comment.authorDeviceId)) return false;
  return mutateMoment(msg.momentId, (m) => {
    if ((m.comments ?? []).some((c) => c.id === comment.id)) return m;
    return { ...m, comments: unionComments(m.comments, [comment]) };
  }) === null;
}

/** Der Kommentar zu einem Moment im KALTEN Bestand — siehe {@link applyArchivedMomentReaction}. */
export function applyArchivedMomentComment(msg: MomentCommentMessage, transportPeerId: string | null | undefined): Promise<boolean> {
  if (!msg?.comment || typeof msg.momentId !== "string") return Promise.resolve(false);
  const comment = cleanComment(msg.comment);
  if (!comment || !isSenderAccountProven(comment.authorDeviceId, transportPeerId)) return Promise.resolve(false);
  return mutateArchivedMoment(msg.momentId, comment.authorDeviceId, (m) => (
    (m.comments ?? []).some((c) => c.id === comment.id) ? m : { ...m, comments: unionComments(m.comments, [comment]) }
  ));
}

/** Moment lokal entfernen (eigener Rückzug bzw. angenommener Fern-Rückzug). */
export function removeMomentLocal(momentId: string): boolean {
  const all = loadMoments();
  const next = all.filter((m) => m.id !== momentId);
  if (next.length === all.length) return false;
  const goneMedia = all.find((m) => m.id === momentId)?.mediaId;
  // Wegnehmen macht den Topf kleiner und geht darum auch bei vollem Speicher —
  // scheitert es trotzdem (gesperrter Seiten-Speicher), liegt der Moment hier
  // WEITER. Dann darf auch keine Lösch-Notiz hinaus: sie nähme ihn den anderen
  // Geräten weg, während er hier steht (1381).
  if (!writeMoments(next)) return false;
  // Erst NACH dem gelungenen Schreiben: sonst wäre das Bild weg und der Moment
  // stünde noch da (**R6** verlangt Wegräumen, nicht Ausräumen).
  dropMomentMedia([goneMedia]);
  // Und derselbe Moment im kalten Bestand (1493). Er liegt dort normalerweise
  // NICHT — aber er kann: ein Geschwistergerät reicht einen längst archivierten
  // Moment beim Voll-Abgleich wieder in den warmen Feed, und dann steht er
  // beidseitig. Ein Rückzug, der nur den warmen Teil trifft, ließe die kalte
  // Fassung stehen und trüge sie in die eigene Wolke. In der Reihe (siehe
  // {@link queueArchiveWork}) kommt das auch dann an, wenn der Umzug ihn gerade
  // erst hinüberschreibt.
  void forgetArchivedMoments([momentId]);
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
  // ZUERST der kalte Bestand, und ausdrücklich VOR jedem `return 0` unten: ein
  // Austritt, der nur den warmen Feed räumt, ließe die alten Momente der Gruppe
  // im Archiv liegen — und von dort gingen sie weiter in die eigene Wolke. Läuft
  // in der Reihe und blockiert den Austritt nicht; die Zahl unten zählt weiter
  // nur den warmen Teil, weil sie den Aufrufern seit jeher das meldet, was JETZT
  // aus dem Feed verschwunden ist.
  //
  // Erfasst wird auch hier allein, was die Gruppen-Kennung trägt (11.8) —
  // dieselbe Regel wie im warmen Feed, kein Raten über die Empfänger-Menge.
  // 2950d: dazu zählt auch die AUFGEHOBENE Kennung (`groupIdClaimed`) — ein
  // Moment, dessen Gruppe beim Empfang noch nicht beglaubigt war, gehört genauso
  // zu ihr. Ohne das blieb er liegen und stand nach dem Wieder-Beitritt erneut da.
  const ofGroup = (m: Moment | null | undefined) => !!m && (m.groupId === groupId || m.groupIdClaimed === groupId);
  void queueArchiveWork(async () => {
    const cold = await readAllArchivedMoments();
    const gone = cold.filter(ofGroup);
    if (!gone.length) return;
    await deleteArchivedMoments(gone.map((m) => m.id));
    dropMomentMedia(gone.map((m) => m.mediaId));
  });
  const all = loadMoments();
  const goneIds = all.filter(ofGroup).map((m) => m.id);
  if (goneIds.length === 0) return 0;
  const gone = new Set(goneIds);
  const goneMedia = all.filter((m) => gone.has(m.id)).map((m) => m.mediaId);
  // Gleiche Regel wie beim einzelnen Rückzug: keine Lösch-Notizen für Momente,
  // die hier noch liegen.
  if (!writeMoments(all.filter((m) => !gone.has(m.id)))) return 0;
  // Und dieselbe Reihenfolge: die Bytes fallen erst, wenn der Eintrag wirklich weg ist.
  dropMomentMedia(goneMedia);
  notify();
  if (!applyingSynced) for (const id of goneIds) syncRemove(POT_MOMENT, id);
  for (const roomId of listMomentPendingRooms()) {
    const items = loadMomentPending(roomId);
    const keep = items.filter((x) => !gone.has(x.momentId));
    if (keep.length === items.length) continue;
    if (keep.length === 0) dropLocal(pendingKey(roomId));
    else storePending(roomId, keep);
  }
  return goneIds.length;
}

/**
 * The waiting moment packets of ONE circle, on my own exit from it (1875f).
 *
 * {@link removeGroupMomentsLocal} clears the queue by the moments it finds in
 * the feed — and returns before that when it finds none. A pending REVOKE has
 * no moment in the feed any more (it goes out after the moment is gone, 1381),
 * so it stayed. It carries its circle (`groupId`, 1673), and so does a pending
 * post. React and comment packets carry only the moment id; they go with the
 * feed clearing above. A revoke queued before 1673 names no circle and cannot
 * be told apart — it stays and runs into its deadline.
 */
export function removeGroupMomentPendingLocal(groupId: string): void {
  if (!groupId) return;
  for (const roomId of listMomentPendingRooms()) {
    const items = loadMomentPending(roomId);
    const keep = items.filter((x) =>
      !((x.kind === "revoke" && x.groupId === groupId) || (x.kind === "post" && x.moment?.groupId === groupId)));
    if (keep.length === items.length) continue;
    if (keep.length === 0) dropLocal(pendingKey(roomId));
    else storePending(roomId, keep);
  }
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
  // Der kalte Bestand zieht MIT um (1493). Ohne das trügen die archivierten
  // Momente weiter die alte Kennung — und ein späterer Austritt aus der Gruppe
  // (`removeGroupMomentsLocal`, sucht nach der NEUEN) fände sie nicht mehr. Sie
  // blieben liegen und gingen weiter in die eigene Wolke.
  //
  // Kein `syncUpsert`: der kalte Bestand steht in keinem Voll-Stand des
  // Verteilers, es gibt also nichts zurückzuschreiben. Der Stempel wächst
  // trotzdem — der Inhalt hat sich geändert, und die Sicherung erkennt genau
  // daran, dass sie das Element neu ablegen muss.
  void queueArchiveWork(async () => {
    const cold = await readAllArchivedMoments();
    const stamp = new Date().toISOString();
    const moved = cold
      .filter((m) => m && (m.groupId === from || m.groupIdClaimed === from))
      .map((m) => ({
        ...m,
        ...(m.groupId === from ? { groupId: to } : {}),
        ...(m.groupIdClaimed === from ? { groupIdClaimed: to } : {}),
        updatedAt: stamp,
      }));
    if (moved.length) await archiveMoments(moved);
  });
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
 *
 * ZWEI WEGE, und der zweite ist kein gelockerter erster (1673). Der erste fragt
 * den Mitglieds-Eintrag; er fällt aus, sobald das Gerät darin abgemeldet ist.
 * Der zweite fragt bei einer GEBUNDENEN Gruppe den Anker — über einen Beleg,
 * den nur ein Gerät bauen kann, das den Konto-Schlüssel der Gründerin hält und
 * ihn selbst beglaubigt hat ({@link isProvenFounderActor}). Kein Index, keine
 * Liste, nichts, was sich ein fremdes Gerät hinschreiben kann (**S17**).
 */
export function mayModerateGroup(groupId: string | null | undefined, deviceId: string | null | undefined): boolean {
  if (!groupId || !deviceId) return false;
  const role = loadGroupMembers(groupId).find(
    (m) => m.deviceId === deviceId || isSenderAccountProven(m.deviceId, deviceId),
  )?.role;
  // 1380: nur noch die Gründerin. `admin` gab es im Kreis nie zu vergeben —
  // die Rolle war allein über die Draht-Lücke im `member_added` erreichbar.
  if (role === "owner") return true;
  return isProvenBoundFounder(groupId, deviceId);
}

/**
 * Den Moment beim VERFASSER auf die Entfernungs-Zeile setzen (statt ihn hart zu
 * löschen). Ohne sie verschwände sein Beitrag wortlos, er stellte ihn wieder ein
 * und erführe nie, warum.
 */
function markMomentRemoved(momentId: string, byName: ShareableName): boolean {
  const all = loadMoments();
  const idx = all.findIndex((m) => m.id === momentId);
  if (idx < 0) return false;
  const at = stampAfter(all[idx].updatedAt);
  const goneMedia = all[idx].mediaId;
  all[idx] = keepRemovedEmpty({ ...all[idx], updatedAt: at, removedBy: { name: byName, at } });
  // Steht die Zeile hier nicht, darf sie auch nicht an die eigenen Geräte reisen
  // — sonst trüge das Schwestergerät eine Markierung, die dieses Gerät nicht hat.
  if (!writeMoments(all)) return false;
  // Der Inhalt ist weg — das Bild auch. Erst nach dem gelungenen Schreiben:
  // scheitert es, steht der Moment unverändert da und behält sein Bild.
  dropMomentMedia([goneMedia]);
  notify();
  // Und dieselbe Zeile auf eine etwaige kalte Fassung (1493).
  void markArchivedRemoved(momentId, byName);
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
function removerDisplayName(groupId: string, transportPeerId: string, claimed: string | undefined): ShareableName {
  const mirrored = loadGroupMembers(groupId).find(
    (m) => m.deviceId === transportPeerId || isSenderAccountProven(m.deviceId, transportPeerId),
  )?.displayName;
  const usable = (name: string | undefined): string => {
    const trimmed = (name ?? "").trim();
    return trimmed && !isDeviceId(trimmed) ? trimmed : "";
  };
  return wireName(usable(mirrored) || usable(claimed));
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
  // Nicht im warmen Feed — dann vielleicht im kalten Bestand (1493). Das lief
  // bis dahin ins Leere, weil ein aus dem Deckel gefallener Moment schlicht
  // gelöscht war; jetzt liegt er noch, und ein Rückzug muss ihn dort auch
  // erreichen. Läuft asynchron nach (der kalte Bestand ist eine Datenbank) und
  // meldet darum weiter `false`: JETZT ist nichts geschehen, und ein „ja", das
  // erst später wahr wird, wäre kein ehrliches ja (**P16**).
  if (!stored) {
    // 2950d: der Rückzug des AUTORS kann den Post überholen (der Post geht live,
    // der Rückzug aus der Outbox). Er wird hier als Lösch-Spur MIT Autor gemerkt
    // — ein später Post desselben Autors wird abgewiesen. Nur der belegte Autor
    // selbst legt so eine Spur; die Moderation braucht den gespeicherten Moment.
    if (!msg.removedBy && typeof msg.authorDeviceId === "string" && isSenderAccountProven(msg.authorDeviceId, transportPeerId)) {
      tombstoneMoment(msg.momentId, msg.authorDeviceId);
    }
    void revokeArchivedMoment(msg, transportPeerId);
    return false;
  }
  const verdict = revokeVerdict(stored, msg, transportPeerId);
  if (verdict.kind === "no") return false;
  // Wartende Pakete zu diesem Moment fallen weg — ein Herz aus der Outbox darf
  // dem entfernten Beitrag nicht hinterherreisen. Nur auf dem Moderations-Weg:
  // beim eigenen Rückzug räumt der Absender seine Outbox selbst.
  if (msg.removedBy) dropMomentFromPending(stored.id);
  if (verdict.kind === "mark") return markMomentRemoved(stored.id, verdict.byName);
  const removed = removeMomentLocal(stored.id);
  if (removed) tombstoneMoment(stored.id);
  return removed;
}

// ── Lösch-Spur gegen Nachzügler (2950d) ─────────────────────────────────────
//
// Ein hart entfernter Moment (Rückzug des Autors, Entfernen durch die
// Moderation) ist danach hier einfach WEG — und genau das ließ ihn
// zurückkommen: ein später Post aus der Outbox des Autors (gesendet vor dem
// Rückzug, angekommen danach) traf auf keinen Eintrag und wurde als neu
// übernommen. Die Spur hält die Kennung eine Weile fest, länger als jede
// Outbox-Frist, und `applyReceivedMoment` weist einen Post mit ihr ab.

const TOMBSTONES_KEY = localKey("aregoland_moments_removed", {
  stays: "transport",
  why: "Kennungen hart entfernter Momente, damit ein später Post aus einer Outbox sie nicht wieder einstellt.",
});
/** Wie lange die Spur hält — länger als die Frist der Momente-Outbox. */
const TOMBSTONE_TTL_MS = 60 * 24 * 60 * 60 * 1000;
/** Deckel der Spur — die ältesten fallen zuerst. */
const TOMBSTONES_CAP = 500;

/**
 * Eine Spur: `at` (Zeitpunkt) — und `author`, wenn sie von einem Rückzug stammt,
 * der VOR seinem Post ankam. Die gilt nur gegen einen Post DIESES Autors; sonst
 * könnte jeder mit einer erfundenen Kennung fremde Momente vorab sperren.
 */
type Tombstone = { at: number; author?: string };

function readTombstones(now = Date.now()): Record<string, Tombstone> {
  try {
    const raw = JSON.parse(readLocal(TOMBSTONES_KEY) ?? "{}") as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const out: Record<string, Tombstone> = {};
    for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
      const t = (typeof v === "number" ? { at: v } : v) as Partial<Tombstone> | null;
      if (!t || typeof t.at !== "number" || now - t.at >= TOMBSTONE_TTL_MS) continue;
      out[id] = typeof t.author === "string" ? { at: t.at, author: t.author } : { at: t.at };
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Steht dieser Moment auf der Lösch-Spur? Mit `authorDeviceId`: gilt eine
 * Autor-Spur auch für DIESEN Autor (dasselbe Konto)?
 */
export function isMomentTombstoned(momentId: string, authorDeviceId?: string): boolean {
  if (!momentId) return false;
  const t = readTombstones()[momentId];
  if (!t) return false;
  if (!t.author) return true;
  return typeof authorDeviceId === "string"
    && (t.author === authorDeviceId || isSenderAccountProven(authorDeviceId, t.author));
}

function tombstoneMoment(momentId: string, author?: string): void {
  if (!momentId) return;
  const now = Date.now();
  const entries = Object.entries({ ...readTombstones(now), [momentId]: author ? { at: now, author } : { at: now } })
    .sort((a, b) => a[1].at - b[1].at)
    .slice(-TOMBSTONES_CAP);
  // Blind im Ergebnis: scheitert das Merken, ist die Folge der alte Zustand —
  // ein Nachzügler könnte den Moment wieder einstellen. Kein Grund, den
  // Rückzug selbst scheitern zu lassen.
  writeLocal(TOMBSTONES_KEY, JSON.stringify(Object.fromEntries(entries)));
}

/**
 * Was aus einem Rückzug für DIESEN gespeicherten Moment folgt — `no` (nichts),
 * `drop` (hart weg) oder `mark` (die Entfernungs-Zeile beim Verfasser).
 *
 * EINE Entscheidung für BEIDE Bestände: den warmen Feed und den kalten (1493).
 * Zwei Fassungen liefen auseinander, und die hier ist eine Rechte-Prüfung —
 * genau die Sorte, bei der das teuer wird.
 *
 * Autorität kommt ausschließlich aus `stored`, nie aus `msg` (**S17**): eine vom
 * Absender behauptete Gruppen-Kennung erteilt nichts. Und auch die ABGELEITETE
 * Kennung des Nachzugs (11.2) erteilt nichts. Das ist keine Feinheit, sondern der
 * Befund zu 1323: Mallory kündigt Alice eine eigene Gruppe an, bestimmt dabei
 * deren Mitglieder-Liste selbst (Bootstrap in `onGroupAnnounce` übernimmt sie
 * samt Rollen) und schreibt Bob hinein. Kommt Bobs Moment bei Alice an, BEVOR
 * sie Bobs echte Gruppe kennt, nimmt `vetClaimedGroupId` ihm die Kennung ab —
 * und der Nachzug ordnet ihn danach Mallorys Gruppe zu. Ohne diese Schranke wäre
 * Mallory ab da Gründerin „seiner" Gruppe und löschte Bobs Beitrag von Alices
 * Gerät, ohne je in seiner Gruppe gewesen zu sein.
 */
type RevokeVerdict =
  | { kind: "no" }
  | { kind: "drop" }
  | { kind: "mark"; byName: ShareableName };

function revokeVerdict(
  stored: Moment,
  msg: MomentRevokeMessage,
  transportPeerId: string | null | undefined,
): RevokeVerdict {
  if (msg.removedBy) {
    if (!transportPeerId) return { kind: "no" };
    // Schon markiert: nichts zu tun (ein zweites Paket erneuert die Zeile nicht).
    if (stored.removedBy) return { kind: "no" };
    const groupId = moderationGroupIdOf(stored);
    if (!mayModerateMoment(stored, transportPeerId)) return { kind: "no" };
    // Der Verfasser (und seine Zweitgeräte) behält die Stelle; alle anderen
    // löschen hart — eine sichtbare Lösch-Spur vor der Gruppe wäre die
    // öffentliche Markierung eines Menschen.
    if (isOwnAccountDevice(stored.authorDeviceId)) {
      return { kind: "mark", byName: removerDisplayName(groupId, transportPeerId, msg.removedBy?.name) };
    }
    return { kind: "drop" };
  }
  if (stored.authorDeviceId !== msg.authorDeviceId) return { kind: "no" };
  if (!isSenderAccountProven(msg.authorDeviceId, transportPeerId)) return { kind: "no" };
  return { kind: "drop" };
}

/**
 * Ein Rückzug für einen Moment, der nur noch im KALTEN Bestand liegt.
 *
 * Dieselbe Entscheidung wie im warmen Feed ({@link revokeVerdict}) — der kalte
 * Bestand ist kein Ort mit schwächeren Regeln. Ohne die Prüfung könnte jeder
 * Absender mit einem `moment_revoke` fremde archivierte Momente von meinem Gerät
 * räumen (**S17**).
 */
function revokeArchivedMoment(
  msg: MomentRevokeMessage,
  transportPeerId: string | null | undefined,
): Promise<void> {
  return queueArchiveWork(async () => {
    const stored = await readArchivedMoment(msg.momentId);
    if (!stored) return;
    const verdict = revokeVerdict(stored, msg, transportPeerId);
    if (verdict.kind === "no") return;
    if (msg.removedBy) dropMomentFromPending(stored.id);
    // NICHT über {@link markArchivedRemoved} — wir stehen hier schon IN der
    // Reihe, und eine Arbeit, die sich selbst hinten anstellt und dann auf sich
    // wartet, kommt nie dran. Darum reiht die Reihe nur an EINER Stelle ein, und
    // der Rumpf ist für sich aufrufbar.
    if (verdict.kind === "mark") { await applyRemovalToArchived(stored, verdict.byName); return; }
    await deleteArchivedMoments([stored.id]);
    dropMomentMedia([stored.mediaId]);
    tombstoneMoment(stored.id);
  });
}

/**
 * Die Entfernungs-Zeile auf eine KALTE Fassung legen — der Verfasser behält die
 * Stelle, der Inhalt fällt weg (11.27). Rumpf ohne Reihe, siehe oben.
 */
async function applyRemovalToArchived(stored: Moment, byName: ShareableName): Promise<void> {
  if (stored.removedBy) return;
  const at = stampAfter(stored.updatedAt);
  await archiveMoments([keepRemovedEmpty({ ...stored, updatedAt: at, removedBy: { name: byName, at } })]);
  // Der Inhalt ist weg — das Bild auch. Erst nach dem gelungenen Ablegen:
  // scheitert es, steht der Moment unverändert da und behält sein Bild.
  dropMomentMedia([stored.mediaId]);
}

/**
 * Dasselbe für den Fall, dass die Entfernung am WARMEN Moment greift und
 * daneben noch eine kalte Fassung liegt.
 *
 * Die gibt es normalerweise nicht — aber sie kann entstehen, wenn ein
 * Geschwistergerät einen längst archivierten Moment beim Voll-Abgleich wieder in
 * den warmen Feed reicht. Ohne diesen Griff bliebe der VOLLE Inhalt kalt liegen,
 * obwohl die Gründerin ihn entfernt hat, und ginge weiter in die eigene Wolke.
 * Derselbe Grund wie bei {@link removeMomentLocal} — eine Entfernung, die nur
 * einen der beiden Bestände trifft, ist keine.
 */
function markArchivedRemoved(momentId: string, byName: ShareableName): Promise<void> {
  return queueArchiveWork(async () => {
    const stored = await readArchivedMoment(momentId);
    if (stored) await applyRemovalToArchived(stored, byName);
  });
}

/**
 * 3005: The cold archive of THIS profile. The archive store is one IndexedDB per
 * device, shared by every profile on it, and carries no profile mark — so the
 * GDPR export must not hand it out whole (it held the other profiles' moments
 * and, through their `mediaId`, their photos). A moment belongs to the active
 * profile when its author or one of its recipients is a device of the active
 * account: the same rule the door applies on receipt (`applyReceivedMoment`,
 * 2950d) and that holds for my own posts. No identity → nothing (fail-closed).
 * Throws through when the archive is unreadable; the caller says so.
 */
export async function readArchivedMomentsOfActiveProfile(): Promise<Moment[]> {
  const cold = await readAllArchivedMoments();
  if (!loadIdentity()?.deviceId) return [];
  // One account check per distinct device id — the person index behind it is
  // built per call, and an archive of group moments repeats the same recipients.
  const seen = new Map<string, boolean>();
  const own = (id: unknown): boolean => {
    if (typeof id !== "string" || !id) return false;
    let hit = seen.get(id);
    if (hit === undefined) { hit = isOwnAccountDevice(id); seen.set(id, hit); }
    return hit;
  };
  return cold.filter((m) => !!m && (own(m.authorDeviceId) || (Array.isArray(m.recipients) && m.recipients.some((r) => own(r?.deviceId)))));
}

/** Gehört diese Geräte-Kennung zu MEINEM Konto (dieses Gerät oder ein Zweitgerät)? */
function isOwnAccountDevice(deviceId: string | null | undefined): boolean {
  const me = loadIdentity();
  if (!deviceId || !me?.deviceId) return false;
  if (deviceId === me.deviceId) return true;
  // 3301 (H5c): a device of one of my further identities (a profile's group
  // addresses the profile) — this device's own key, or one of its devices.
  if (ownIdentityForDevice(deviceId) || listIdentities().some((r) => r.deviceIds.includes(deviceId))) return true;
  return isSenderAccountProven(deviceId, me.deviceId);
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
    else storePending(roomId, keep);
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
function matchMomentGroup(moment: Moment, candidates: MomentGroupCandidate[]): string | null {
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
      (m) => m.deviceId === moment.authorDeviceId || isSenderAccountProven(m.deviceId, moment.authorDeviceId),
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
// localStorage-Kontingent sprengen, gleiche Regel wie beim Chat-Spiegel).
//
// SEIT 1461 liegen die Bytes gar nicht mehr am gespeicherten Moment, sondern im
// Medien-Speicher. Damit zerfällt der Spiegel in zwei Stücke, und das ist der
// ganze Gewinn:
//
//   • Der EINTRAG (Text, Zeit, Autor, Herzen, Kommentare) ist jetzt winzig. Er
//     ist nicht mehr `volatileItem` und reist darum über die persistente Outbox
//     wie jeder andere Topf — er kommt beim Schwestergerät auch an, wenn es
//     gerade offline war. Vorher konnte ein Moment mit Foto NUR live ankommen.
//   • Die BYTES hängt der Spiegel für die Reise wieder an
//     (`inlineMomentMedia`) — das bleibt live-only. Und weil der Voll-/Delta-
//     Stand sie nicht mehr tragen kann (er wird synchron gebaut, der Medien-
//     Speicher antwortet asynchron), gibt es dafür den Nachreiche-Lauf
//     {@link pushMomentMediaToOwnDevices}: er läuft genau dann, wenn ein
//     Geschwistergerät seinen Stand abgeholt hat — der ist in dem Augenblick
//     nachweislich online.
//
// Der Voll-Stand trug die Bytes ohnehin nur bis zu einem Budget von 6 Mio.
// Zeichen (≈ 22 Fotos); dass der Feed jetzt 200 Momente fassen kann, hätte er
// nie bedient. Der Nachreiche-Lauf hält genau dieses Budget bei.

const POT_MOMENT = definePot<Moment>("moment");

/**
 * Medien-Budget eines Nachreiche-Laufs (Zeichen der Data-URLs, neueste zuerst).
 * Dieselbe Zahl, die vorher den Voll-Stand deckelte: mehr ging noch nie in einem
 * Zug an ein Geschwistergerät, und ein Lauf, der 200 Fotos auf einmal auf die
 * Leitung legt, blockiert sie für alles andere.
 */
const SYNC_MEDIA_BUDGET = 6_000_000;

/**
 * 3892v: about how many characters a stored medium takes as a data URL, from
 * the size on the entry (`mediaBytes`, base64 = 4/3) — without reading it. 0
 * where the entry names no size (an old entry): then it is read as before.
 */
function momentMediaChars(moment: Moment): number {
  return typeof moment.mediaBytes === "number" && moment.mediaBytes > 0 ? Math.ceil((moment.mediaBytes * 4) / 3) : 0;
}

/** Erster Start nach dem Einbau: so viele Momente (neueste zuerst) nachreichen. */
const SYNC_BACKFILL_CAP = 30;
const SYNC_BACKFILL_KEY = localKey("aregoland_moments_sync_backfill", {
  stays: "marker",
  why: "Einmal-Merker: der alte Bestand an Momenten wurde schon an den Verteiler nachgereicht.",
});

/** true, WÄHREND eine Lösch-Notiz vom eigenen Gerät greift — dann nicht zurücksenden. */
let applyingSynced = false;

function withoutMedia(moment: Moment): Moment {
  if (!moment.photo && !moment.video) return moment;
  const { photo: _photo, video: _video, ...rest } = moment;
  return rest as Moment;
}

/**
 * Den Stand eines Moments an meine anderen Geräte geben.
 *
 * `withMedia` hängt die Bytes für die Reise wieder an — die Medien-Kennung reist
 * dabei MIT (`keepId`), damit beide Geräte auf DASSELBE Medium zeigen. Das
 * Nachladen ist asynchron, das Spiegeln bleibt „abschicken und weiter": kein
 * Aufrufer wartet darauf, und der Moment liegt zu diesem Zeitpunkt lokal schon.
 * Genau das Muster von `mirrorChatMessage`.
 *
 * Liegen die Bytes nicht mehr hier (`null`), wird der Eintrag TROTZDEM
 * gespiegelt — anders als beim Weg zum Kontakt. Drüben ist es mein eigenes
 * Gerät: es soll den Moment kennen (Text, Zeit, Herzen, Rückzug), und das Bild
 * holt der Nachreiche-Lauf nach, sobald es wieder da ist.
 */
function mirrorMoment(moment: Moment, withMedia: boolean, bytesFrom?: Moment): void {
  if (applyingSynced) return;
  if (!withMedia) { syncUpsert(POT_MOMENT, withoutMedia(moment)); return; }
  // Die Bytes liegen dem Aufrufer noch vor (gerade ausgewählt, gerade über die
  // Leitung gekommen) — dann geht der Spiegel SOFORT raus, ohne Umweg über den
  // Medien-Speicher. Das spart bei einem 3-MB-Video nicht nur das Lesen, es
  // hält den Spiegel auch im selben Zug wie das Ablegen: 1381 verlangt „erst
  // schreiben, dann spiegeln", und je kürzer der Abstand, desto weniger kann
  // dazwischenkommen.
  const bytes = bytesFrom?.photo ?? bytesFrom?.video ?? moment.photo ?? moment.video;
  // 3892v: a medium above the catch-up's budget does not ride along live. A
  // 54 MB video handed to the own-device sync was serialized and sealed in
  // several 74-M-character copies at once, on top of the copies the receive
  // had just made — the Galaxy's WebView died of a V8 OOM at that moment
  // (heap at its limit, the original lost). The entry goes; the medium stays
  // where it is, as the catch-up below would have left it too.
  const tooBig = (bytes?.length ?? 0) > SYNC_MEDIA_BUDGET
    || (!bytes && momentMediaChars(moment) > SYNC_MEDIA_BUDGET);
  if (tooBig) { syncUpsert(POT_MOMENT, withoutMedia(moment)); return; }
  if (!moment.mediaId || bytes) {
    const kind = bytesFrom?.video ?? moment.video ? "video" : "photo";
    syncUpsert(POT_MOMENT, bytes ? { ...moment, [kind]: bytes } : moment);
    return;
  }
  void inlineMomentMedia(moment, true)
    .catch(() => null)
    .then((full) => {
      if (applyingSynced) return;
      // Ohne Bytes wird der Eintrag TROTZDEM gespiegelt (siehe oben) — drüben
      // ist mein eigenes Gerät, es soll den Moment kennen.
      syncUpsert(POT_MOMENT, full ?? moment);
    });
}

/**
 * Was dieses Gerät zu den Momenten hinausgibt: der WARME Feed. Der kalte Bestand
 * (`moment-archive.ts`) steht bewusst nicht darin — er wird synchron gelesen
 * werden müsste, was eine Datenbank nicht kann, und der Verteiler steckt hier in
 * Schleifen, die pro Eintrag laufen (**P10**).
 *
 * DASS DAS GEFAHRLOS IST, hängt an 1445: Ein Eintrag, der in der Historie steht
 * und im Bestand fehlt, gilt seither NICHT mehr als gelöscht — der Verteiler
 * verlangt dafür einen Beleg (`removalEvidence`, `sync-engine.ts`), und „der
 * Bestand ist gedeckelt" steht dort ausdrücklich als Grund, der KEINER ist. Ein
 * umgezogener Moment wird dem Schwestergerät also nicht weggenommen; es deckelt
 * und archiviert selbst. Vor 1445 stand hier das Gegenteil, und das war richtig:
 * damals wurde aus einem fehlenden Eintrag eine Löschung auf allen Geräten.
 *
 * OHNE Medien-Bytes, und das ist keine Kürzung, sondern der Stand: die Bytes
 * liegen seit 1461 im Medien-Speicher, der Eintrag trägt nur noch die Kennung.
 * Sie asynchron nachzuladen kann diese Stelle nicht — `readState()` wird
 * synchron gebaut und steckt beim Verteiler in Schleifen, die pro Eintrag laufen.
 * Nachgereicht werden sie darum getrennt ({@link pushMomentMediaToOwnDevices}).
 *
 * `withoutMedia` ist darum KEIN Rest aus der alten Fassung, sondern der Riegel
 * für das Zeitfenster davor: Momente aus einem älteren App-Stand tragen ihre
 * Bytes noch am Eintrag, bis der Umzug bei ihnen war (er läuft beim Start im
 * Hintergrund). Ohne ihn legte ausgerechnet ein noch nicht umgezogenes Gerät
 * seinen gesamten Foto-Bestand in EINE Nachricht — der frühere Deckel von
 * 6 Mio. Zeichen ist mit dem Voll-Stand weggefallen. Ihre Bytes verlieren diese
 * Momente dadurch nicht: der Nachreiche-Lauf nimmt sie ausdrücklich mit.
 */
export function momentSyncState(): Moment[] {
  return loadMoments().map(withoutMedia);
}

/**
 * Ein Geschwistergerät hat gerade seinen Stand abgeholt — jetzt die Medien
 * hinterher.
 *
 * DAS IST DER MOMENT, in dem es sich lohnt: wer eben gefragt hat, ist online.
 * Ein Medien-Paket läuft live (nicht über die Outbox, es ist zu groß dafür), und
 * live erreicht nur, wer da ist. Alles andere wäre Raten.
 *
 * `syncResend` statt `syncUpsert`: das hier ist keine ÄNDERUNG, sondern dasselbe
 * noch einmal. Über `syncUpsert` bekäme jeder Moment bei jedem Treffen eine neue
 * Sequenz-Nummer, und die Geschwistergeräte lieferten sich denselben Bestand
 * fortan im Kreis als „neu" aus.
 *
 * Gedrosselt, weil zwei Geräte beim Treffen beide fragen (und ein Geschwister auf
 * altem Stand auch öfter fragen darf): sonst liefen 22 Fotos mehrfach hintereinander
 * über die Leitung.
 */
const MEDIA_CATCHUP_THROTTLE_MS = 60_000;
/** 2950d: Drossel und Gedächtnis JE Geschwistergerät — wer fragt, zählt. */
const lastMediaCatchup = new Map<string, number>();
/**
 * 2950d: was dieses Gerät einem Geschwister in dieser Sitzung schon
 * nachgereicht hat (`Moment-Id|Medien-Kennung`). Vorher ging bei JEDEM Treffen
 * der ganze Bestand bis zum Budget noch einmal hinaus — dieselben 22 Fotos
 * immer wieder, und was hinter dem Budget lag, kam nie dran. Bewusst nur im
 * Speicher: nach einem Neustart wird einmal nachgereicht, das ist die sichere
 * Seite (das Paket ist live, und ob es ankam, sagt niemand).
 */
const mediaPushedTo = new Map<string, Set<string>>();

async function pushMomentMediaToOwnDevices(peerId = ""): Promise<void> {
  const now = Date.now();
  if (now - (lastMediaCatchup.get(peerId) ?? 0) < MEDIA_CATCHUP_THROTTLE_MS) return;
  lastMediaCatchup.set(peerId, now);
  let pushed = mediaPushedTo.get(peerId);
  if (!pushed) { pushed = new Set(); mediaPushedTo.set(peerId, pushed); }
  let budget = SYNC_MEDIA_BUDGET;
  // Neueste zuerst — `loadMoments` liefert schon so sortiert.
  for (const moment of loadMoments()) {
    // AUCH die noch nicht umgezogenen (Bytes am Eintrag, keine Kennung): der
    // Voll-Stand hat sie oben abgestreift, also sind sie sonst die einzigen, deren
    // Bild gar nicht mehr hinüberkäme. `inlineMomentMedia` reicht sie unverändert
    // durch, weil es ohne Kennung nichts nachzuladen gibt.
    if (!momentHasMedia(moment)) continue;
    const mark = `${moment.id}|${moment.mediaId ?? ""}`;
    if (pushed.has(mark)) continue;
    // 3892v: the size stands on the entry — a medium that cannot fit is not
    // read at all (before, every round read each large video in full first).
    if (momentMediaChars(moment) > budget) continue;
    const full = await inlineMomentMedia(moment, true).catch(() => null);
    const bytes = (full?.photo?.length ?? 0) + (full?.video?.length ?? 0);
    if (!full || !bytes) continue;
    // 2950d: `continue`, nicht `break` — ein Video über dem Rest-Budget hielt
    // vorher jedes kleinere Foto dahinter auf.
    if (bytes > budget) continue;
    budget -= bytes;
    syncResend(POT_MOMENT, full);
    pushed.add(mark);
  }
}

/**
 * Stand von einem EIGENEN Gerät übernehmen. Keine Absender-Bindung wie beim
 * P2P-Empfang: der Verteiler-Kanal ist bereits konto-verschlüsselt (Umschlag aus
 * dem Konto-Geheimnis), sein Absender ist per Konstruktion ein eigenes Gerät — und
 * gespiegelt wird auch, was ein KONTAKT geschrieben hat (wie beim Chat-Spiegel).
 * LWW über `updatedAt`; ist der Stand nicht neuer, werden nur Herzen/Kommentare
 * vereinigt und fehlende Medien-Bytes angenommen.
 */
async function applySyncedMoment(raw: Moment): Promise<boolean> {
  // Was von einem eigenen Gerät hereinkommt, wird EINMAL auf Form gebracht, bevor
  // irgendein Zweig es anfasst (Befund 1323u): der `newer`-Zweig nahm `...incoming`
  // roh und legte dabei `["CARLA",{"boese":1},"CARLA","",123]` ab, während der
  // andere Zweig säuberte. Kein Recht entstand daraus — beim Lesen wird ohnehin
  // sanitisiert —, aber im Speicher lag je nach Weg etwas anderes, und zwei Zweige
  // sagten Verschiedenes. Der Anspruch bekommt dieselbe Form-Schranke wie beim
  // Empfang; er ist auch hier nichts, was ein anderer setzen dürfte.
  const raw2: Moment = raw && typeof raw === "object"
    ? { ...raw, moderators: sanitizeModerators(raw.moderators), groupIdClaimed: sanitizeClaimedGroupId(raw.groupIdClaimed) }
    : raw;
  if (!raw2 || typeof raw2.id !== "string" || !raw2.id) return false;
  if (typeof raw2.authorDeviceId !== "string" || typeof raw2.text !== "string") return false;
  if (typeof raw2.createdAt !== "string" || typeof raw2.updatedAt !== "string") return false;
  if (!Array.isArray(raw2.recipients)) return false;
  // Die Bytes kommen unter der MITGEREISTEN Kennung in den Medien-Speicher
  // (1461) — beide meiner Geräte sollen auf dasselbe Medium zeigen. Das läuft
  // VOR jedem Zweig, denn es geschieht auch, wenn der Eintrag selbst gar nicht
  // mehr neu ist: genau so kommt ein Nachreiche-Lauf an, der nur die Bytes zu
  // einem längst bekannten Moment bringt.
  //
  // Ein Paket OHNE Kennung und OHNE Bytes ist der Regelfall (Herz/Kommentar);
  // eines mit Bytes, aber ohne Kennung, kann nur aus einem älteren App-Stand
  // kommen — dann bekommt es hier eine frische.
  const incoming: Moment = await internalizeMomentMedia(raw2);
  const all = loadMoments();
  const idx = all.findIndex((m) => m.id === incoming.id);
  if (idx < 0) {
    // `false` heißt für den Verteiler: nicht übernommen — er merkt sich diesen
    // Stand darum NICHT als gesehen (`applyIncomingUpsert` schreibt Historie und
    // Lösch-Notiz nur bei `true`) und bietet ihn beim nächsten Zustands-Austausch
    // erneut an. Genau die Wiederholung, die wir wollen: eine, die auf das
    // nächste Treffen wartet, statt den vollen Speicher im Takt anzurennen.
    const fresh = settleMediaWaiting(keepRemovedEmpty(incoming));
    if (!writeMoments([fresh, ...all])) {
      dropMomentMedia([incoming.mediaId]);
      return false;
    }
    // Die Entfernungs-Zeile nimmt den Verweis heraus — dann zeigt auf die eben
    // abgelegten Bytes nichts mehr.
    if (incoming.mediaId && fresh.mediaId !== incoming.mediaId) dropMomentMedia([incoming.mediaId]);
    notify();
    return true;
  }
  const local = all[idx];
  const newer = (local.updatedAt ?? "") < (incoming.updatedAt ?? "");
  const hearts = unionHearts(local.hearts, incoming.hearts);
  const comments = unionComments(local.comments, incoming.comments);
  const merged: Moment = settleMediaWaiting(keepRemovedEmpty(newer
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
        // Ein Reaktions-Spiegel reist ohne Medium; fehlt hier eines, ist seines
        // besser als gar keines. Seit 1461 ist das ein VERWEIS statt der Bytes —
        // die liegen an dieser Stelle bereits im Medien-Speicher
        // (`internalizeMomentMedia` oben, unter genau dieser Kennung).
        ...(!local.mediaId && incoming.mediaId
          ? { mediaId: incoming.mediaId, ...(incoming.mediaKind ? { mediaKind: incoming.mediaKind } : {}) }
          : {}),
        // Bestands-Stand aus einer älteren App-Fassung: dort hingen die Bytes noch
        // am Eintrag. `internalizeMomentMedia` hat sie oben schon in den Speicher
        // gelegt und durch eine Kennung ersetzt — hier bleibt der Fall nur stehen,
        // damit ein Paket, das den Medien-Speicher nicht erreicht hat, sein Bild
        // trotzdem mitbringt statt es zu verlieren.
        ...(!local.mediaId && !local.photo && incoming.photo ? { photo: incoming.photo } : {}),
        ...(!local.mediaId && !local.video && incoming.video ? { video: incoming.video } : {}),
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
      }));
  if (JSON.stringify(merged) === JSON.stringify(local)) {
    // Der Eintrag hat sich nicht gerührt — die BYTES können trotzdem gerade
    // angekommen sein (Nachreiche-Lauf zu einem längst bekannten Moment). Der
    // Verteiler bekommt weiterhin `false`: es gibt nichts Neues zu verbuchen.
    return false;
  }
  all[idx] = merged;
  if (!writeMoments(all)) {
    // Steht der neue Stand nicht, war auch das Ablegen der Bytes umsonst — außer
    // der HIER liegende Moment zeigt schon auf dieselbe Kennung.
    if (incoming.mediaId && incoming.mediaId !== local.mediaId) dropMomentMedia([incoming.mediaId]);
    return false;
  }
  // Auf welche Bytes zeigt jetzt nichts mehr? Das können die alten sein (ein
  // frischerer Stand brachte ein anderes Medium mit oder gar keines) oder die
  // gerade abgelegten (die Entfernungs-Zeile hat den Verweis genommen).
  for (const gone of [local.mediaId, incoming.mediaId]) {
    if (gone && gone !== merged.mediaId) dropMomentMedia([gone]);
  }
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
    // Seit 1461 tragen fast alle Stände KEINE Bytes mehr: der Eintrag ist klein
    // und geht darum ganz normal über die Outbox, auch an ein Gerät, das gerade
    // offline ist. Nur der Medien-Spiegel und der Nachreiche-Lauf hängen sie an.
    volatileItem: (m) => !!(m?.photo || m?.video),
    applyUpsert: (m) => applySyncedMoment(m),
    applyRemove: (id) => {
      applyingSynced = true;
      try { return removeMomentLocal(id); } finally { applyingSynced = false; }
    },
    readState: () => momentSyncState(),
    // Ein Geschwistergerät hat gerade seinen Stand geholt — der trägt seit 1461
    // nur die Verweise. Jetzt die Bytes hinterher: wer eben gefragt hat, ist in
    // diesem Augenblick nachweislich online, und live ist der einzige Weg, den
    // ein Medien-Paket hat.
    afterStateSent: (peerId) => { void pushMomentMediaToOwnDevices(peerId); },
  });
  backfillMomentsToOwnDevices();
}

// ── Pending-Outbox pro Leitung (Muster task-invitations) ─────────────────────

export type PendingMomentItem =
  | { kind: "post"; momentId: string; moment: Moment }
  // `groupId` (1673): der Moment ist beim Zustellen schon weg (erst hier weg,
  // dann hinaus — 1381), also kann der Sende-Weg die Gruppe für den Beleg nicht
  // mehr nachschlagen. Optional, weil ein wartender Rückzug von vorher keinen hat.
  | { kind: "revoke"; momentId: string; msg: MomentRevokeMessage; groupId?: string }
  | { kind: "react"; momentId: string; msg: MomentReactMessage }
  | { kind: "comment"; momentId: string; msg: MomentCommentMessage };

/** Dedupe-Slot: Post/Rückzug teilen einen Slot pro Moment; die EIGENE Reaktion
 *  hält nur den letzten Stand; Kommentare sind je Id eigenständig. */
function pendingSlot(item: PendingMomentItem): string {
  if (item.kind === "react") return `r:${item.momentId}`;
  if (item.kind === "comment") return `c:${item.msg.comment.id}`;
  return `p:${item.momentId}`;
}

const pendingKeyOf = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung für Momente, Rückzüge, Reaktionen und Kommentare.",
});

function pendingKey(roomId: string): LocalKey {
  return pendingKeyOf(roomId);
}

export function loadMomentPending(roomId: string): PendingMomentItem[] {
  // Ebenfalls ohne Brett, aus demselben Grund wie {@link loadMoments}: hier
  // warten ganze Momente samt Bild-Daten, und `addMomentPending` meldet ehrlich
  // `false`, wenn das Einreihen scheitert. Eine Warteschlange, die ein Paket
  // fuehrt, das nirgends liegt, wuerde es beim Zustellen aus dem Nichts senden.
  try {
    const raw = JSON.parse(localStorage.getItem(pendingKey(roomId)) ?? "[]");
    if (!Array.isArray(raw)) return [];
    // 1490bi: a waiting post points at its recipient list like a feed entry.
    if (!raw.some((x) => x?.kind === "post" && typeof x.moment?.recipientsRef === "string")) return raw;
    const table = readRecipientTable();
    return raw.map((x: PendingMomentItem) => (x?.kind === "post" && x.moment ? { ...x, moment: expandMoment(x.moment, table) } : x));
  } catch {
    return [];
  }
}

/**
 * Paket in die Leitungs-Outbox legen. Dedupe pro Slot (frischer Stand ersetzt);
 * ein Rückzug räumt ALLES Wartende zum Moment (Post/Reaktion/Kommentar dürfen
 * ihn nicht überholen) und wartet selbst immer (2950d). Deckel je Leitung: ist
 * er erreicht, wird das NEUE Paket abgewiesen (`false`), nie ein altes verdrängt.
 *
 * `false` = das Paket wartet NICHT; der Empfänger bekommt es nie. Der Absender
 * erfährt daraus nur, dass sein eigener Speicher dicht ist ({@link
 * momentsStorageFailure}) — nie, wer es bekommen hat und wer nicht (**P9**).
 *
 * Gemessen (1381a): hier liegt der eigentliche Verbrauch. Ein Post reist mit
 * seinen Medien-Bytes in JEDE Leitung, deren Gegenstelle gerade offline ist —
 * bei sechs offline Empfängern füllen fünf Posts mit normalem Foto den gesamten
 * 5-MiB-Speicher der App, lange bevor der 20er-Deckel je Leitung greift.
 */
export function addMomentPending(roomId: string, item: PendingMomentItem, ack: AckId = null): boolean {
  const before = loadMomentPending(roomId);
  // 2754 (0.1.68): only the post has a place for its state (the full view);
  // a heart, a comment and a withdrawal fold into the row above the group list.
  const stamped = stampReceipt(item, "group-moment", ack, item.kind === "post" ? circleSending("moment", item.momentId) : undefined);
  if (item.kind === "revoke") {
    // 2950d: THE REVOKE ALWAYS WAITS. Until then it was dropped when a post entry
    // without a receipt id lay here („it never went out"). That entry also lies
    // while its send is IN FLIGHT — the flush and the door clear it only after
    // the line took the bytes. A revoke in that window was dropped, the post
    // arrived, and the moment stood over there for good. A revoke for a moment
    // the member never got costs one small packet; that member files it at once
    // (`use-p2p-handlers.ts`, the moment is not standing there).
    const items: PendingMomentItem[] = before.filter((x) => x.momentId !== item.momentId);
    // Never refused for the cap: a revoke that does not wait is a moment that
    // stays standing over there.
    items.push(stamped);
    announceCirclePending();
    return storePending(roomId, items);
  }
  const slot = pendingSlot(item);
  const rest = before.filter((x) => pendingSlot(x) !== slot);
  // 2950d: full means refusing the NEW entry and saying so (`false`) — never
  // silently pushing out the oldest. `slice(-20)` took the oldest waiting
  // entry with it, a post or a revoke too, and nobody learned of it.
  if (rest.length >= PENDING_CAP_PER_ROOM) return false;
  const items = [...rest, stamped];
  const stored = storePending(roomId, items);
  if (stored) noteCircleParked(roomId, stamped);
  return stored;
}

/** 1758l: write the whole queue of one line — the writer the receipt operations need (`circle-receipt-queues.ts`). */
export function writeMomentPending(roomId: string, items: PendingMomentItem[]): boolean {
  announceCirclePending();
  if (items.length === 0) { dropLocal(pendingKey(roomId)); return true; }
  return storePending(roomId, items);
}

/**
 * Ist `x` GENAU dieser Eintrag — nicht nur einer im selben Slot (2950d)?
 *
 * Der Slot ist die Entdopplung beim Einreihen; zum Räumen nach einem
 * Sende-Erfolg ist er zu grob. Post und Rückzug teilen sich einen Slot, die
 * eigenen Herzen eines Moments auch: ging das Herz „an" gerade hinaus, während
 * der Mensch es schon wieder ausschaltete, räumte der Erfolg des „an" das
 * wartende „aus" mit weg — und der Rückzug eines gerade gesendeten Posts fiel
 * dem Erfolg dieses Posts zum Opfer. Beide kamen nie an.
 */
function samePendingEntry(x: PendingMomentItem, item: PendingMomentItem): boolean {
  if (pendingSlot(x) !== pendingSlot(item) || x.kind !== item.kind) return false;
  if (x.kind === "react" && item.kind === "react") return x.msg?.at === item.msg?.at && x.msg?.on === item.msg?.on;
  if (x.kind === "post" && item.kind === "post") return (x.moment?.updatedAt ?? "") === (item.moment?.updatedAt ?? "");
  return true;
}

export function removeMomentPending(roomId: string, item: PendingMomentItem): void {
  const items = loadMomentPending(roomId).filter((x) => !samePendingEntry(x, item));
  if (items.length === 0) dropLocal(pendingKey(roomId));
  else storePending(roomId, items);
  announceCirclePending();
}

/**
 * Den wartenden Post BEENDEN statt ihn wegzuwerfen (2950d) — für den Fall, dass
 * sein Medium hier nicht mehr liegt und er so nicht hinausgehen kann.
 *
 * Vorher fiel der Eintrag einfach aus der Warteschlange. Im Sende-Buch blieb
 * das Mitglied dann als „vorgemerkt" stehen, ohne dass irgendetwas noch für es
 * lief — der Zustand am Moment stand für immer auf „wird zugestellt". Ein
 * beendeter Eintrag sagt die Wahrheit: nicht zugestellt (**P16**), und
 * „Erneut senden" versucht es wieder, sobald das Medium zurück ist.
 */
export function endMomentPostTrying(roomId: string, item: PendingMomentItem, now: number = Date.now()): void {
  const items = loadMomentPending(roomId);
  let hit = false;
  const next = items.map((x) => {
    if (!samePendingEntry(x, item)) return x;
    hit = true;
    return { ...x, _receipt: { ...receiptOf(x), triesUntil: now } } as unknown as PendingMomentItem;
  });
  if (!hit) return;
  storePending(roomId, next);
  announceCirclePending();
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

// ── Umzug des Bestands in den Medien-Speicher (1461) ────────────────────────

/**
 * Die Merker liegen im Medien-Speicher, nicht im Schlüssel-Speicher — der Grund
 * steht dort ausführlich (`moment-media.ts`, `META_STORE`): beide Läufe greifen
 * genau dann, wenn der Schlüssel-Speicher voll ist, und ein Merker dort wäre der
 * erste abgelehnte Schreibvorgang. Dann liefe der volle Scan bei jedem Start
 * wieder, ausgerechnet auf dem Gerät am Anschlag.
 */
const MEDIA_MIGRATION_FLAG = "media-migrated";

/**
 * Holt die Bytes aus den Momenten, die vor der Trennung entstanden sind: jedes
 * Foto/Video wandert in den Medien-Speicher, der Moment behält nur die
 * `mediaId`. Läuft einmal pro Gerät, danach steht die Marke.
 *
 * **DAS IST DER FALL, DER WEHTUT** (**S15**): Ein Gerät, das durch genau diese
 * Momente randvoll ist, ist beim Umzug der Normalfall, nicht die Ausnahme —
 * 19 Fotos genügten. Der Weg muss also funktionieren, wenn im Schlüssel-Speicher
 * kein Byte mehr frei ist. Er tut es, und zwar aus drei Gründen:
 *
 *  1. Die IndexedDB nimmt weiter an, während der Schlüssel-Speicher voll ist —
 *     in 1445b gemessen (1 MB ging problemlos durch). Genau dann, wenn der
 *     Medien-Speicher gebraucht wird, ist er da.
 *  2. Der Rückschreib-Vorgang macht den Schlüssel KLEINER. Ein bestehender
 *     Schlüssel, der schrumpft, geht auch auf einem randvollen Gerät durch: der
 *     Browser gibt den alten Wert im selben Zug frei.
 *  3. Und er läuft für jeden Schlüssel EINZELN, neueste Momente zuerst. Der
 *     erste gelungene Rückschreib-Vorgang macht Platz für alles Weitere.
 *
 * REIHENFOLGE IST HIER DIE GANZE SICHERHEIT: erst werden ALLE Bytes eines
 * Schlüssels abgelegt, dann wird der Schlüssel EINMAL neu geschrieben. Stirbt
 * der Lauf dazwischen (Tab zu, Absturz), bleibt der Rest unangetastet und der
 * nächste Lauf macht dort weiter — nie zeigt ein Moment auf Bytes, die nicht
 * abgelegt sind.
 *
 * Scheitert das Ablegen eines Mediums, bleibt SEIN Moment unverändert (Bytes
 * inline) statt auf ein Medium zu zeigen, das es nicht gibt. Die Marke fällt
 * dann nicht, und der nächste Start versucht es erneut.
 */
export async function migrateInlineMomentMedia(): Promise<void> {
  if (await readMomentMediaFlag<string>(MEDIA_MIGRATION_FLAG)) return;
  let complete = true;

  /**
   * Moment id → the fresh media id this run gave it.
   *
   * THE SAME MOMENT LIES HERE MORE THAN ONCE: in the feed, and again in every
   * line outbox it waits in. Without this map each of those copies went through
   * {@link externalizeMomentMedia} and got an id — and a byte copy — of its own.
   * Measured with one short video and six offline lines (1408u): 7 rows,
   * 21 million characters for a single 3 MB video. Nothing was lost and the
   * orphans fell away by themselves after 30 days, but it happened on exactly
   * the device the move exists for — the one already at the wall.
   *
   * The everyday path has always done it this way: the delivery door parks the
   * STORAGE form, so one `mediaId` serves every line
   * (`use-calendar-sync-outbox.ts`, `park:`). The move now produces the same
   * state as a fresh post instead of a shape of its own.
   */
  const assigned = new Map<string, string>();

  const moveAll = async (list: Moment[]): Promise<{ next: Moment[]; changed: boolean }> => {
    const next: Moment[] = [];
    let changed = false;
    for (const m of list) {
      if (!m || (!m.photo && !m.video)) { next.push(m); continue; }
      // Already assigned means: these very bytes already lie under that id. The
      // store call repeats (idempotent, same key) — what does NOT happen is a
      // second row.
      const known = assigned.get(m.id);
      const moved = known ? await storeMomentMedia(m, known) : await externalizeMomentMedia(m);
      if (moved.photo || moved.video) complete = false; // Ablegen scheiterte
      else {
        changed = true;
        if (moved.mediaId) assigned.set(m.id, moved.mediaId);
      }
      next.push(moved);
    }
    return { next, changed };
  };

  /**
   * 2950d: the moved copies go into a FRESH read, not into the snapshot the move
   * started from. Between the two lie the `await`s of the media store — a heart,
   * a received moment, a revoke written meanwhile was overwritten by the stale
   * list. Only an entry still unchanged (same stamp, still carrying its bytes) is
   * replaced; anything else stays as it now lies, and the next run takes it.
   */
  const fold = <T extends { id?: string; updatedAt?: string; photo?: string; video?: string }>(
    fresh: T[], moved: Map<string, Moment>, stampOf: Map<string, string>,
  ): T[] => fresh.map((m) => {
    const r = m?.id ? moved.get(m.id) : undefined;
    if (!r || !(m.photo || m.video) || (m.updatedAt ?? "") !== stampOf.get(m.id!)) return m;
    return r as unknown as T;
  });
  const movedOnly = (before: Moment[], after: Moment[]) => {
    const moved = new Map<string, Moment>();
    const stampOf = new Map<string, string>();
    before.forEach((m, i) => {
      const a = after[i];
      if (m?.id && a && a !== m && !a.photo && !a.video) { moved.set(m.id, a); stampOf.set(m.id, m.updatedAt ?? ""); }
    });
    return { moved, stampOf };
  };

  // Der Feed selbst.
  try {
    const snapshot = loadMoments();
    const { next, changed } = await moveAll(snapshot);
    if (changed) {
      const { moved, stampOf } = movedOnly(snapshot, next);
      const merged = fold(loadMoments(), moved, stampOf);
      // Nicht abgelegt heißt nicht umgezogen — sonst fiele die Marke und der Umzug
      // liefe nie wieder an (1445).
      if (!writeMoments(merged)) complete = false;
      // Was zwischendurch geändert wurde, trägt seine Bytes noch — der nächste Lauf.
      else if (merged.some((m) => m?.photo || m?.video)) complete = false;
    }
  } catch {
    complete = false;
  }

  // Und die Leitungs-Outboxen. HIER sitzt der eigentliche Verbrauch (gemessen
  // 1381a): ein Post reist mit seinen Bytes in JEDE Leitung, deren Gegenstelle
  // gerade offline ist — bei sechs offline Empfängern füllten fünf Posts mit
  // normalem Foto den ganzen Speicher. Der Feed allein umzuziehen hätte das
  // Problem also nur zur Hälfte gelöst.
  for (const roomId of listMomentPendingRooms()) {
    try {
      const items = loadMomentPending(roomId);
      const posts = items.filter((x): x is Extract<PendingMomentItem, { kind: "post" }> => x?.kind === "post");
      if (!posts.some((x) => x.moment?.photo || x.moment?.video)) continue;
      const snapshot = posts.map((x) => x.moment);
      const { next } = await moveAll(snapshot);
      // 2950d: dieselbe frische Lesung wie beim Feed — ein Paket, das während
      // des Ablegens eingereiht oder geräumt wurde, bleibt, wie es jetzt liegt.
      const { moved, stampOf } = movedOnly(snapshot, next);
      const fresh = loadMomentPending(roomId);
      if (fresh.length === 0) continue;
      const freshMoments = fresh.map((x) => (x?.kind === "post" ? x.moment : null));
      const folded = fold(freshMoments.map((m) => m ?? ({} as Moment)), moved, stampOf);
      const rewritten = fresh.map((x, i) => (x?.kind === "post" && folded[i] !== x.moment ? { ...x, moment: folded[i] } : x));
      if (!storePending(roomId, rewritten)) complete = false;
      else if (rewritten.some((x) => x?.kind === "post" && (x.moment?.photo || x.moment?.video))) complete = false;
    } catch {
      complete = false;
    }
  }

  // Die Marke fällt nur, wenn wirklich alles umgezogen ist. Ein halber Umzug wird
  // beim nächsten Start fortgesetzt; schon umgezogene Momente tragen keine Bytes
  // mehr und werden dabei übersprungen.
  if (complete) await writeMomentMediaFlag(MEDIA_MIGRATION_FLAG, new Date().toISOString());
}

// ── Aufräumen: Bytes ohne Moment ────────────────────────────────────────────

/** Wann zuletzt aufgeräumt wurde (Merker im Medien-Speicher, siehe oben). */
const MEDIA_SWEEP_FLAG = "media-swept-at";
/** Medien ohne Moment — Id → wann sie zum ersten Mal so gesehen wurde (ms). */
const MEDIA_ORPHAN_FLAG = "media-orphans";
/** Höchstens einmal am Tag. */
const MEDIA_SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;
/**
 * Wie lange ein Medium ohne Moment liegen bleibt, bevor es fällt. Großzügig wie
 * beim Chat: wer aus der Sicherung zurückholt und dabei seine Momente NICHT
 * zurückbekommt (die Medien kommen unabhängig davon), hat einen Monat Zeit, es
 * zu wiederholen. Zu lange liegen zu lassen kostet Platz im großzügigen
 * Medien-Speicher; zu früh zu löschen kostet die Bilder endgültig.
 */
const MEDIA_ORPHAN_GRACE_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Sammelt jede `mediaId`, auf die ein Moment zeigt — Feed UND Leitungs-Outboxen.
 *
 * DIESE LISTE IST DIE GANZE SICHERHEIT des Aufräumens: eine vergessene Quelle ist
 * ein Bild, das gelöscht wird, obwohl noch etwas darauf zeigt. Darum wird hier
 * selbst geparst und bei kaputtem JSON GEWORFEN, statt wie `loadMoments` still
 * auf `[]` auszuweichen — ein unlesbarer Feed sähe sonst aus wie „referenziert
 * nichts" und nähme alle Bilder mit.
 */
function collectReferencedMomentMediaIds(): { ids: Set<string>; hasSource: boolean } {
  const ids = new Set<string>();
  const take = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const m of list as Moment[]) if (m?.mediaId) ids.add(m.mediaId);
  };
  const rawFeed = localStorage.getItem(MOMENTS_KEY);
  take(rawFeed ? JSON.parse(rawFeed) : []);
  for (const roomId of listMomentPendingRooms()) {
    const raw = localStorage.getItem(pendingKey(roomId));
    if (!raw) continue;
    const items = JSON.parse(raw) as PendingMomentItem[];
    if (!Array.isArray(items)) continue;
    take(items.filter((x) => x?.kind === "post").map((x) => (x as { moment: Moment }).moment));
  }
  // Der Feed-Schlüssel fehlt ganz: dann ist „nichts gelesen" von „nichts
  // referenziert" nicht zu unterscheiden — und ein Zurückholen, dessen Momente
  // noch nicht geschrieben sind, sähe aus wie „alles verwaist".
  return { ids, hasSource: rawFeed !== null };
}

/**
 * Wirft die Medien weg, auf die kein Moment mehr zeigt.
 *
 * Nötig, seit die Bytes nicht mehr IM Moment stecken: fällt ein Moment aus dem
 * Feed (200er-Deckel, zurückgezogen, Gruppe verlassen), fällt nur noch der
 * VERWEIS — die Bytes blieben sonst für immer liegen und wanderten weiter in die
 * Sicherung.
 *
 * ZWEI LÄUFE MIT ABSTAND, nicht sofort: ein Medium wird abgelegt, BEVOR sein
 * Moment im Feed steht — dazwischen liegt ein `await`. Ein Lauf, der einfach
 * löscht, was er gerade nicht referenziert sieht, erwischt genau den gerade
 * eintreffenden Moment. Darum zählt nicht, wie ALT ein Medium ist, sondern wie
 * lange es schon OHNE Moment dasteht.
 *
 * Auf `storedAt` darf sich das ausdrücklich NICHT stützen, so nahe es liegt: aus
 * der Sicherung zurückgeholte Medien tragen den ALTEN Zeitstempel von damals
 * (`momentMediaBinarySource.write`). Eine Alters-Schonfrist träfe also
 * ausgerechnet sie.
 */
export async function sweepOrphanedMomentMedia(): Promise<void> {
  const now = Date.now();
  const last = Date.parse((await readMomentMediaFlag<string>(MEDIA_SWEEP_FLAG)) ?? "");
  if (Number.isFinite(last) && now - last < MEDIA_SWEEP_INTERVAL_MS) return;

  // Wirft bei einem unlesbaren Feed — dann wird lieber gar nicht geräumt.
  const scan = collectReferencedMomentMediaIds();
  if (!scan.hasSource) return;
  // 1490bi: the recipient lists nothing points at any more go with the same daily run.
  sweepRecipientLists();
  // Und der KALTE Bestand zählt genauso (1493): ein archivierter Moment zeigt
  // auf sein Bild wie jeder andere. Ohne diese Zeile nähme der Lauf den
  // umgezogenen Momenten nach 30 Tagen ihre Bilder weg — der Umzug rettete dann
  // die Zeile und verlöre das Foto, also genau die Hälfte eines Verlusts, den
  // niemand bemerkt. Wirft durch (wie `collectReferencedMomentMediaIds`): wer
  // den kalten Bestand gerade nicht lesen kann, räumt nicht.
  for (const id of await archivedMomentMediaIds()) scan.ids.add(id);
  const seen = (await readMomentMediaFlag<Record<string, number>>(MEDIA_ORPHAN_FLAG)) ?? {};
  const next: Record<string, number> = {};
  const doomed: string[] = [];

  // Nur die Ids, ohne eine einzige DataURL anzufassen.
  for (const meta of await listMomentMediaMeta()) {
    if (scan.ids.has(meta.id)) continue;
    // 1490bd: a small version is referenced by whatever references its medium.
    if (meta.id.endsWith(".s") && scan.ids.has(meta.id.slice(0, -2))) continue;
    const since = seen[meta.id] ?? now;
    if (now - since >= MEDIA_ORPHAN_GRACE_MS) doomed.push(meta.id);
    else next[meta.id] = since;
  }

  await deleteMomentMedia(doomed);

  // Erst NACH dem Löschen: scheitert das, steht die Marke nicht und der nächste
  // Lauf nimmt denselben Stand noch einmal vor. Und die Marke zuerst, die
  // Merkliste danach — geht die Liste verloren, fängt jede Frist neu an (es wird
  // dann nichts gelöscht statt zu früh, die sichere Richtung); geht die MARKE
  // verloren, fährt jeder App-Start wieder den vollen Scan.
  await writeMomentMediaFlag(MEDIA_SWEEP_FLAG, new Date(now).toISOString());
  await writeMomentMediaFlag(MEDIA_ORPHAN_FLAG, next);
}
