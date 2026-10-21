/**
 * Umzug einer Bestandsgruppe auf eine gebundene Kennung (Aufgabe 1414,
 * Card 11.36 im Kreis-Modul).
 *
 * WARUM ÜBERHAUPT. Seit 1380 trägt eine neu angelegte Gruppe ihre Gründerin in
 * der Kennung (`group-g<Anker><Zufall>`, `group-founder-binding.ts`). Eine
 * Bestandsgruppe (`group-…`, `fg-…`) hat diesen Anker nicht und kann ihn nicht
 * nachrüsten: der Anker STECKT in der Kennung, also muss die Kennung sich
 * ändern. Bei ihnen blieb darum offen, was 1380 geschlossen hat — wer eine
 * solche Gruppe bei jemandem ankündigt, der sie noch nicht kennt, füllt dessen
 * leeren Spiegel samt Rollen und kann sich zur Gründerin ernennen; über dieses
 * erschlichene Hausrecht auch fremde Momente löschen (11.27). Das stand in
 * Card 11.35 als bewusst getragene Grenze. Aras schließt sie (1380s): „Ja,
 * Umzug machen. Auch wenn was verloren geht, ist egal, da ist nichts wichtiges,
 * noch."
 *
 * WER UMZIEHT: NUR DIE GRÜNDERIN. Der Anker ist der Fingerabdruck ihres
 * Konto-Schlüssels; niemand sonst kann eine gültige neue Kennung erzeugen. Eine
 * Gruppe, deren Gründerin nie wieder aktiv wird, bleibt darum alt — das ist die
 * verbleibende Restfläche, kein Versäumnis. Wer NICHT die Gründerin ist, zieht
 * nichts von sich aus um; er folgt dem Umzug, wenn er ihn angekündigt bekommt
 * ({@link followGroupMove}).
 *
 * DER UMZUG IST EINE KETTE, UND SIE DARF NICHT HALB DASTEHEN. An der Kennung
 * hängen Verlauf, wartende Nachrichten, Momente, Pinnwand, Abstimmungen,
 * Wer-bringt-was, Stundenplan, Kosten, Budget, Bereiche, Einstellungen und die
 * Anhang-Bytes. Darum steht die Absicht ZUERST im Umzugs-Buch
 * (`group-move-log.ts`) und erst danach wird geschoben: bricht die App
 * mittendrin ab, nimmt der nächste Start dieselbe Kette an derselben Stelle
 * wieder auf. Jeder Schritt heißt „alles mit der alten Kennung auf die neue" und
 * ist darum wiederholbar; nach dem zweiten Lauf findet er nichts mehr — dieselbe
 * Bauform wie der Familien-Rückbau (`family-group-migrate.ts`). Der Unterschied
 * ist genau der, um den es geht: dort BLIEB die Kennung.
 *
 * JEDES GERÄT ZIEHT SEINEN EIGENEN BESTAND UM. Es wird nichts kopiert und
 * nichts verschickt: der Umzug bewegt ausschließlich, was auf DIESEM Gerät
 * liegt. Meine anderen Geräte und die Mitglieder haben ihre eigene Fassung
 * derselben Gruppe und ziehen sie selbst um, sobald sie von der neuen Kennung
 * erfahren — über den Geräte-Abgleich (`GroupMeta.movedFrom`) bzw. über die
 * Einladung (`P2PGroupEvent.movedFrom`). Der Weg über die Leitung sagt also nur
 * „diese Gruppe heißt jetzt so"; WAS daraufhin bewegt wird, entscheidet allein
 * das empfangende Gerät aus seinem eigenen Bestand (**S13**, **S17**).
 *
 * Diese Zusage steht nicht von selbst: seit der Geräte-Spiegel am Speicher-Punkt
 * hängt (1649), meldet JEDE neu geschriebene Verlaufs-Zeile sich an die eigenen
 * Geräte — und der Umzug schreibt den ganzen Alt-Block unter der neuen Kennung.
 * Getragen wird sie darum von einer ausdrücklichen Absage (`{ mirror: false }`
 * in `moveGroupChatLocal`, Begründung dort). Wer sie entfernt, verschickt wieder
 * bis zu 500 Nachrichten samt Bild-Bytes je Umzug (1649n, Befund des Testers).
 *
 * DER UMZUG IST ERST FERTIG, WENN DIE ANDEREN ES WISSEN. „Hier umgezogen" und
 * „angekündigt" sind zwei verschiedene Stufen, und beide stehen im Buch
 * (`group-move-log.ts`). Sonst wäre die Einladung ein Einmal-Schuss: zwischen
 * dem lokalen Umzug und dem Ablegen in der Outbox liegt ein Fenster, und was
 * dort verlorengeht, greift kein späterer Start je wieder auf — die Gründerin
 * schriebe in der neuen Gruppe, alle anderen säßen in der alten (**P5**, Befund
 * des Testers 1414s). Die Nachhol-Liste steht in
 * {@link pendingGroupMoveAnnouncements}, der Haken in
 * {@link markGroupMoveAnnounced}.
 *
 * ES GIBT KEINE LÖSCH-NOTIZ AUF DIE ALTE KENNUNG. Sie wäre ein Wettlauf mit dem
 * Neuzugang der neuen Gruppe, und der Verlierer räumt seinen Inhalt weg, bevor
 * er ihn umziehen konnte — Begründung bei `deleteGroupMetaLocalOnly`. Die alte
 * Kennung bleibt stattdessen als Wegweiser im Umzugs-Buch stehen und kann nie
 * wieder eine Gruppe werden.
 *
 * WAS NICHT MITKOMMT — die eine Sache, und sie steht so auch in der Card: die
 * noch nicht zugestellten INHALTS-Pakete der alten Gruppe (ein Moment, ein
 * Pinnwand-Foto, eine Abstimmung, die beim Umzug in einer Outbox warten). Sie
 * gingen an eine Gruppe, die der Empfänger noch nicht hat, und fielen dort
 * fail-closed durch; sie werden mit der alten Kennung geräumt. Wartende
 * NACHRICHTEN kommen dagegen mit — die bringen ihre Gruppe beim Senden selbst
 * mit (`moveGroupChatLocal`, Punkt 3).
 */

import {
  loadGroupMembers,
  saveGroupMembers,
  loadGroupMeta,
  saveGroupMeta,
  deleteGroupMembers,
  deleteGroupMetaLocalOnly,
  refreshOwnFounderProof,
  setGroupMoveFollowHook,
} from "@/app/lib/menschen-group-members";
import { deriveBoundGroupIdFor } from "@/app/lib/group-founder-binding";
import { groupOwnership, namesForeignOwner } from "@/app/lib/group-ownership";
import { kreisDeviceId, kreisIdentityId } from "@/app/lib/identities/kreis-identity";
import {
  allGroupMoves,
  beginGroupMove,
  finishGroupMove,
  finishGroupMoveAnnounce,
  openGroupMoves,
  unannouncedGroupMoves,
  groupMovedTo,
} from "@/app/lib/group-move-log";
import { isBoundGroupId, isGroupRoomId } from "@/app/lib/room-id";
import { loadOwnLinkedDeviceIds } from "@/app/lib/device-sync";
import { getAccountRoster } from "@/app/lib/account-devices";
import { verifyAccountKeyCertificate } from "@/app/lib/account-key-cert";
import { signWithAccountKey } from "@/app/lib/account-key";
import { verifyAnyIdentitySignature } from "@/app/auth/crypto";
import type { P2PGroupEvent } from "@/app/lib/p2p-manager";
import { moveGroupChatLocal, moveGroupPendingFilesLocal, loadPersistedChats, savePersistedChat } from "@/app/lib/chats";
import { moveGroupMomentsLocal } from "@/app/lib/moments";
import { moveGroupPinboardLocal } from "@/app/lib/pinboard";
import { moveGroupPollsLocal } from "@/app/lib/poll";
import { moveGroupBringListsLocal } from "@/app/lib/bring-list";
import { moveGroupFoodOffersLocal } from "@/app/lib/food-offers";
import { moveGroupTimetableLocal } from "@/app/lib/group-timetable";
import { moveGroupCostsLocal } from "@/app/lib/cost-split";
import { moveGroupBudgetLocal } from "@/app/lib/group-budget";
import { moveGroupAreaState } from "@/app/lib/group-areas";
import { moveGroupSettings } from "@/app/lib/menschen-groups";
import { moveAttachmentsForGroup } from "@/app/lib/group-attachments";
import { purgeGroupContentLocal } from "@/app/lib/group-teardown";
import { removeGroupEventPendingForGroup } from "@/app/lib/group-event-pending";
import { isChatMuted, setChatMuted } from "@/app/lib/chat-mute";
import { readDraft, writeDraft, clearDraft } from "@/app/lib/drafts";

/**
 * Ein Umzug, wie ihn die Oberfläche zum Ankündigen braucht. Zwei Quellen, gleiche
 * Form: was {@link migrateGroupsToBoundIds} gerade bewegt hat, und was nach
 * {@link pendingGroupMoveAnnouncements} noch anzukündigen ist. Angekündigt wird
 * aus der zweiten — die erste kennt nur diesen einen Lauf.
 */
export interface GroupMoveResult {
  from: string;
  to: string;
  /** Name der Gruppe zur Zeit des Umzugs (für die Ankündigung an die Mitglieder). */
  name: string;
}

/** Die Kladden, die an einer Gruppen-Kennung hängen (wie in `group-teardown.ts`). */
const DRAFT_KEYS = [
  (id: string) => `chat:${id}`,
  (id: string) => `chat-editing:${id}`,
  (id: string) => `kreis-pinboard:${id}`,
  (id: string) => `kreis-pinboard-link:${id}`,
  (id: string) => `kreis-moment:${id}`,
];

/**
 * ALLES an einer Gruppen-Kennung auf eine neue umschreiben, außer den
 * Stammdaten (Meta + Mitglieder) — das exakte Gegenstück zu
 * {@link purgeGroupContentLocal}, und bewusst mit derselben Liste in derselben
 * Reihenfolge. Stünde die Liste hier anders, liefen die beiden auseinander: der
 * eine räumte die Pinnwand, der andere zöge sie nicht um, und die Lücke fiele
 * erst auf, wenn ein Nutzer sie vermisst.
 *
 * Rein lokal, kein Server, kein P2P. Wiederholbar: der zweite Lauf findet unter
 * der alten Kennung nichts mehr.
 */
export function moveGroupContentLocal(from: string, to: string): void {
  if (!from || !to || from === to) return;

  // Inhalts-Töpfe.
  moveGroupMomentsLocal(from, to);
  moveGroupPinboardLocal(from, to);
  moveGroupPollsLocal(from, to);
  moveGroupBringListsLocal(from, to);
  moveGroupFoodOffersLocal(from, to);
  moveGroupTimetableLocal(from, to);
  moveGroupCostsLocal(from, to);
  moveGroupBudgetLocal(from, to);

  // Einstellungen der Gruppe: Bereichs-Schalter (geteilt + persönlich
  // ausgeblendet + Reihenfolge) und die Anruf-Knopf-Einstellung.
  moveGroupAreaState(from, to);
  moveGroupSettings(from, to);

  // Die Bytes hinter Pinnwand-Fotos und Kosten-Belegen liegen in IndexedDB und
  // tragen die Gruppe als Feld — ohne diesen Griff wären sie nach dem Umzug
  // Waisen und fielen der Räumung der alten Kennung zum Opfer. Bewusst nicht
  // abgewartet, wie beim Räumen: der Umzug darf nicht daran hängen, ob
  // IndexedDB gerade antwortet.
  // 2950e: the later purge of the old id (`deleteAttachmentsForGroup(from)`)
  // cannot overtake this move: both wait on the one cached `openDb()` promise
  // and so open their readwrite transactions on the same store in call order,
  // and IndexedDB runs overlapping readwrite transactions in creation order.
  void moveAttachmentsForGroup(from, to).catch(() => { /* best-effort */ });

  // Chat: Verlauf, Karte in der Liste, wartende Nachrichten und Dateien.
  moveGroupChatLocal(from, to);
  void moveGroupPendingFilesLocal(from, to).catch(() => { /* best-effort */ });
  if (isChatMuted(from)) { setChatMuted(to, true); setChatMuted(from, false); }

  // Angefangene, nie abgeschickte Texte an dieser Gruppe (Kladde, rein lokal).
  for (const key of DRAFT_KEYS) {
    const text = readDraft(key(from));
    if (!text) continue;
    writeDraft(key(to), text);
    clearDraft(key(from));
  }
}

/**
 * Eine Gruppe, die MIR gehört, auf eine gebundene Kennung umziehen. Liefert den
 * Umzug oder null, wenn nichts zu tun war.
 *
 * `targetId` gibt die Kennung vor (Wiederaufnahme eines abgebrochenen Umzugs);
 * ohne sie wird sie AUS DEM KONTO-SCHLÜSSEL ABGELEITET
 * ({@link deriveBoundGroupIdFor}) — nicht gewürfelt. Das ist der Grund, warum
 * hier überhaupt mehr als ein Gerät stehen darf: alle Geräte des Kontos rechnen
 * dieselbe Ziel-Kennung aus, ohne sich abzusprechen.
 *
 * Schlägt die Ableitung fehl, hat dieses Gerät (noch) keinen Konto-Schlüssel —
 * das Fenster eines frisch verknüpften Geräts, das seinen Erst-Schnappschuss
 * erwartet. Dann passiert NICHTS: eine Kennung mit einem Wegwerf-Schlüssel als
 * Anker wäre schlimmer als die ungebundene Gruppe, denn sie verlöre bei der
 * nächsten Konvergenz ihre Gültigkeit — und anders als beim Anlegen
 * (`createGroup`) gibt es hier keinen harmlosen Rückfall: der Umzug wäre dann
 * ein Umzug ins Nichts.
 */
async function moveOwnGroup(oldId: string, targetId?: string): Promise<GroupMoveResult | null> {
  const newId = targetId ?? await deriveBoundGroupIdFor(oldId);
  if (!newId) return null;

  // Die Absicht steht VOR dem ersten Schreibvorgang im Buch. Ein zweiter Anlauf
  // bekommt daraus dieselbe Ziel-Kennung wie der erste — würfelte er eine neue,
  // läge der halb umgezogene Bestand danach auf zwei Gruppen.
  const to = beginGroupMove(oldId, newId);
  if (!to) return null;

  // Die Stammdaten werden HIER gelesen und nicht oben: zwischen dem Anfang
  // dieser Funktion und dieser Zeile liegt ein `await`, und in genau dem Fenster
  // kann {@link followGroupMove} über den Geräte-Abgleich dazwischenfahren —
  // dasselbe Gerät, dieselbe Gruppe, ausgelöst davon, dass ein anderes Gerät
  // meines Kontos denselben (weil abgeleiteten) Umzug schon gemeldet hat. Oben
  // gelesen wären Meta und Mitglieder danach ein Stand, den es nicht mehr gibt;
  // hier gelesen ist es der von jetzt (Befund des Testers, 1450 Schritt L).
  const meta = loadGroupMeta(oldId);
  const members = loadGroupMembers(oldId);

  // Stammdaten zuerst: ohne Meta ist die Gruppe für jeden Inhalts-Topf eine
  // Waise, und `saveGroupMembers` würde den Gründer-Nachweis auf eine Gruppe
  // ausstellen, die es noch nicht gibt.
  if (meta && !loadGroupMeta(to)) {
    saveGroupMeta({
      id: to,
      name: meta.name,
      avatar: meta.avatar,
      // Das Anlege-Datum ist das der GRUPPE, nicht das des Umzugs — die Gruppe
      // gibt es ja schon, sie heißt nur anders.
      createdAt: meta.createdAt,
      movedFrom: oldId,
      // 3509s: the same group under a new id — how it came to me moves along.
      arrival: meta.arrival,
    });
  }
  if (members.length > 0 && loadGroupMembers(to).length === 0) {
    saveGroupMembers(to, members);
  }
  // Vor allem anderen ausstellen, nicht nebenher: die Einladung geht direkt im
  // Anschluss raus und muss den Nachweis schon tragen.
  await refreshOwnFounderProof(to, loadGroupMembers(to));

  moveGroupContentLocal(oldId, to);

  // Die alte Kennung abbauen: erst die Stammdaten (ohne Lösch-Notiz an meine
  // anderen Geräte, siehe Kopf), dann der Rest. Der Rest ist nach dem Umzug nur
  // noch, was NICHT mitkommen konnte — die wartenden Inhalts-Pakete.
  //
  // Die wartenden GRUPPEN-EREIGNISSE müssen ausdrücklich mit weg (dasselbe tut
  // `leaveGroup` beim Austritt, und aus demselben Grund): ein dort liegendes
  // `group_announce` auf die alte Kennung ist eine Einladung in eine Gruppe, die
  // es nicht mehr gibt. Beim Empfänger, der schon umgezogen ist, liefe sie gegen
  // die Riegel; bei einem, der es nicht ist, hielte sie die alte Gruppe am
  // Leben. Beides will niemand.
  deleteGroupMembers(oldId);
  deleteGroupMetaLocalOnly(oldId);
  removeGroupEventPendingForGroup(oldId);
  purgeGroupContentLocal(oldId);

  finishGroupMove(oldId);
  // Der Name kommt aus der LEBENDEN Gruppe. Ist der Umzug im Fenster oben schon
  // von {@link followGroupMove} erledigt worden, steht unter der alten Kennung
  // nichts mehr — und ein leerer Name hier hieße beim Aufrufer „ohne
  // Umbenennungs-Hinweis ankündigen" (`runGroupMoves` prüft `move.name`).
  return { from: oldId, to, name: loadGroupMeta(to)?.name ?? meta?.name ?? "" };
}

/**
 * Einem fremden Umzug FOLGEN: meinen eigenen Bestand von der alten auf die neue
 * Kennung ziehen und die alte Karte abbauen. Für Mitglieder (Einladung mit
 * `movedFrom`) und für meine eigenen Zweitgeräte (Geräte-Abgleich).
 *
 * Hier wird NICHTS geprüft und NICHTS geglaubt — das gehört an die Aufruf-Stelle
 * und ist dort auch: der Empfangs-Weg lässt einen Umzug nur zu, wenn die
 * ankündigende Person in MEINEM Spiegel die Gründerin der alten Gruppe ist
 * (**S17**), und der Geräte-Abgleich ist ohnehin konto-verschlüsselt. Diese
 * Funktion bewegt danach ausschließlich, was hier schon liegt.
 */
export function followGroupMove(from: string, to: string): void {
  if (!from || !to || from === to) return;
  // Nur von einer BESTANDS-Kennung auf eine gebundene. Eine gebundene Gruppe ist
  // schon am Ziel; sie „weiterzuziehen" wäre kein Umzug, sondern eine Übernahme.
  if (!isGroupRoomId(from) || isBoundGroupId(from) || !isBoundGroupId(to)) return;
  // Schon gefolgt? Dann ist nichts mehr zu tun — aber das Buch wird trotzdem
  // geführt, damit der Riegel gegen die Wiederkehr der alten Kennung steht.
  // 2950e: the book may already send this id ELSEWHERE (an earlier move, own
  // or followed). Then that move stands; following this one as well would
  // split the group over two targets.
  if (beginGroupMove(from, to) !== to) return;
  // 2950e: already followed and nothing left under the old id — every later
  // sync of the new group carries `movedFrom` and called this again, running
  // the whole move-and-purge each time over nothing.
  if (allGroupMoves().some((m) => m.from === from && m.done)
      && !loadGroupMeta(from) && loadGroupMembers(from).length === 0) return;
  // 1705: Eine Absage über GENAU DIESE Gruppe ist damit erledigt — der Umzug ist
  // ja angekommen (die Heilung: das Gründer-Gerät kündigt an, Grund (1) trägt
  // ohne jede Bewilligung, und was das Zweitgerät nicht belegen konnte, ist
  // gegenstandslos). GERÄUMT WIRD SIE WEITER UNTEN, von
  // `purgeGroupContentLocal` — dort münden alle vier Wege, an denen eine
  // Gruppen-Kennung ausgemustert wird, und eine Aussage hat einen Ort
  // (**A22**, **S12**). Hier stand bis 1705j ein zweiter Aufruf dafür.
  // DIE GRUPPE MUSS AM ZIEL EIN ZUHAUSE HABEN, BEVOR HIER ETWAS ABGERÄUMT WIRD.
  //
  // Darunter stehen vier Zeilen, die die alte Kennung ABBAUEN — Stammdaten,
  // wartende Ereignisse, Inhalt. Steht am Ziel keine Meta, ist die Gruppe danach
  // NIRGENDS mehr: nicht unter der alten Kennung (gerade gelöscht) und nicht
  // unter der neuen (nie angelegt). Der Verlauf liegt zwar umgeschrieben da,
  // aber ohne Meta, ohne Mitglieder und ohne Karte ist er unerreichbar — und
  // nichts sagt es (**P16**: was nicht abgelegt wurde, gilt als nicht geschehen;
  // hier gälte das Umgekehrte als geschehen).
  //
  // Gemessen (1450, Befund des Testers, nachgemessen gegen f091c39c): mit einem
  // Ziel ohne Meta bleiben `loadGroupMeta` für BEIDE Kennungen null und beide
  // Mitglieder-Listen leer — und zwar OHNE jede Verschränkung, der bloße Aufruf
  // genügt. Beide heutigen Aufruf-Stellen legen die Meta vorher an (der
  // Geräte-Abgleich in `applyIncomingGroup`, der Empfangs-Weg in
  // `use-p2p-handlers.ts` — dort verlangt `isMove` ein `accept`-Urteil, und das
  // gibt es nur mit `evt.groupMeta.founderProof`). Die Zusage hing damit an der
  // REIHENFOLGE bei zwei fremden Aufrufern, nicht an dieser Funktion; ein
  // dritter Aufrufer oder eine Umstellung dort hätte sie still gekippt
  // (**S12**: unmöglich machen, nicht verbieten).
  //
  // Mitgenommen wird ausschließlich MEIN EIGENER lokaler Stand unter der alten
  // Kennung — nichts aus dem Paket, nichts vom Draht (**S17**). Das ist genau
  // das, was der Kopf dieser Funktion zusagt („bewegt ausschließlich, was hier
  // schon liegt"); bisher galt es für den Inhalt und nicht für die Stammdaten.
  const quellMeta = loadGroupMeta(from);
  const quellMitglieder = loadGroupMembers(from);
  if (quellMeta && !loadGroupMeta(to)) {
    saveGroupMeta({
      id: to,
      name: quellMeta.name,
      avatar: quellMeta.avatar,
      // Das Anlege-Datum ist das der GRUPPE, nicht das des Umzugs — dieselbe
      // Regel wie in `moveOwnGroup`.
      createdAt: quellMeta.createdAt,
      // 3509s: how the group came to me moves along (my own record).
      arrival: quellMeta.arrival,
      movedFrom: from,
    });
  }
  if (quellMitglieder.length > 0 && loadGroupMembers(to).length === 0) {
    // `saveGroupMembers` zieht den Gründer-Nachweis selbst nach, wenn es meine
    // eigene gebundene Gruppe ist (`refreshOwnFounderProof`, 1380).
    saveGroupMembers(to, quellMitglieder);
  }
  moveGroupContentLocal(from, to);
  deleteGroupMembers(from);
  deleteGroupMetaLocalOnly(from);
  removeGroupEventPendingForGroup(from);
  purgeGroupContentLocal(from);
  finishGroupMove(from);
  // DEN AUSLÖSER WEITERGEBEN. Ohne diese Zeile blieb das ZWEITGERÄT eines
  // Mitglieds in der alten Gruppe zurück (Befund des Testers, 1414f) — der
  // gespaltene Zustand, den das Deckblatt ausschließt (**P5**).
  //
  // Warum es nur hier zu machen ist: Die Einladung erreicht je Mensch genau EIN
  // Gerät (`buildGroupRecipients` nimmt die kanonische Kennung der Person, nicht
  // jedes ihrer Geräte). Der einzige Weg zu den übrigen ist der Geräte-Abgleich,
  // und der liest den Auslöser aus `movedFrom` an der Meta. Bei der Gründerin
  // schreibt ihn `moveOwnGroup`; beim Mitglied entstand die neue Meta aus dem
  // Draht und trug ihn nicht — also erfuhr dort nie jemand von dem Umzug.
  //
  // Das ist keine Behauptung aus dem Paket, die weitergereicht wird (**S17**):
  // die Aufruf-Stelle hat vorher geprüft, dass der Absender in MEINEM Spiegel
  // die Gründerin der alten Gruppe ist. Was hier weitergeht, ist mein eigenes
  // Urteil darüber, an meine eigenen Geräte.
  const meta = loadGroupMeta(to);
  if (!meta) return;
  if (meta.movedFrom !== from) saveGroupMeta({ ...meta, movedFrom: from });
  // DER KARTEN-NAME KOMMT AUS DER META, nicht aus dem, was der Umzug mitbringt.
  // Die alte Karte kann einen Zusatz tragen („… (umgezogen)"), den die Gründerin
  // kurz zuvor auf die alte Kennung geschickt hat — und der zog mit auf die
  // neue, wo dann die LEBENDE Gruppe den Hinweis trug, der sagen sollte „hier
  // nicht mehr" (Befund des Testers, 1414e). Die Karte ist eine Abbildung der
  // Meta; wo die beiden auseinanderlaufen, gilt die Meta.
  const chat = loadPersistedChats().find((c) => c.id === to);
  if (chat && (chat.name !== meta.name || chat.avatarUrl !== (meta.avatar ?? chat.avatarUrl))) {
    savePersistedChat({ ...chat, name: meta.name, avatarUrl: meta.avatar ?? chat.avatarUrl });
  }
}

/**
 * Der Lauf beim App-Start. Zwei Teile, und beide müssen laufen:
 *
 *  1. **Abgebrochene Umzüge wieder aufnehmen.** Was im Buch offen steht, wird zu
 *     Ende geführt — mit derselben Ziel-Kennung wie beim ersten Anlauf.
 *  2. **Eigene Bestandsgruppen umziehen.** Jede Gruppe der alten Sorte, die
 *     MEINEM KONTO gehört ({@link groupOwnership}) — nicht mehr nur die, deren
 *     Gründer-Eintrag genau DIESES Gerät nennt. Wer sein Handy ersetzt, zieht
 *     seine Bestandsgruppen also am Ersatzgerät um (1450 Schritt B).
 *
 * Nicht angefasst: Gruppen, die mir nicht gehören (ich kann für sie keine
 * gültige Kennung erzeugen), System-Gruppen (die baut `safe-space.ts` ohnehin
 * ab) und alles, was schon gebunden ist.
 *
 * Liefert die durchgeführten Umzüge, damit der Aufrufer sie ankündigen kann.
 */
export async function migrateGroupsToBoundIds(myDeviceId: string): Promise<GroupMoveResult[]> {
  if (!myDeviceId) return [];
  const done: GroupMoveResult[] = [];

  // (1) Wiederaufnahme. Zuerst, damit ein halb umgezogener Bestand nicht neben
  // einem zweiten, frischen Umzug derselben Gruppe zu liegen kommt.
  for (const open of openGroupMoves()) {
    const result = await moveOwnGroup(open.from, open.to);
    if (result) done.push(result);
  }

  // (2) Der eigentliche Lauf. Über die Mitglieder-Listen statt über die Meta:
  // eine Gruppe ohne Mitglieder-Eintrag hat keinen Eigentümer, den ich prüfen
  // könnte — und ohne Eigentümer bin ich es nicht.
  for (const id of await ownUnboundGroupIds(myDeviceId)) {
    const result = await moveOwnGroup(id);
    if (result) done.push(result);
  }
  return done;
}

/**
 * Umzüge, von denen die Mitglieder noch nichts wissen — die Nachhol-Liste des
 * Aufrufers, der ankündigt (`runGroupMoves` in `App.tsx`).
 *
 * WARUM DAS NICHT AM RÜCKGABEWERT VON {@link migrateGroupsToBoundIds} HÄNGT
 * (Befund des Testers, 1414s): Dort steht nur, was DIESER Lauf bewegt hat. Der
 * Umzug ist danach abgehakt, die Einladung aber noch nicht raus — und zwischen
 * beidem liegt ein Fenster (App wird zugemacht, Speicher voll, Leitung wirft),
 * in dem die Ankündigung verschwand, ohne dass ein späterer Start sie je wieder
 * aufgriff. Dann schriebe die Gründerin in der neuen Gruppe, während alle
 * anderen in der alten sitzen; und anders als beim Zweitgerät (1414f) heilt das
 * kein Geräte-Abgleich, weil bei den Mitgliedern gar nichts angekommen ist.
 *
 * Der Stand steht darum im Buch und nicht im Arbeitsspeicher, und der
 * Nachhol-Weg ist DERSELBE wie der erste Versuch: es gibt nur eine Stelle, die
 * ankündigt, und nur einen Haken, der sie beendet.
 *
 * ANKÜNDIGEN DARF JEDES GERÄT DER GRÜNDERIN, nicht nur das, das umgezogen ist
 * ({@link ownFoundedGroup}) — und das ist bewusst WEITER als beim Umzug selbst.
 * Der Grund ist ein zweiter Befund des Testers (1414ac): Geht die Ankündigung im
 * Fenster verloren UND startet das Gründer-Gerät nie wieder (verloren, ersetzt,
 * kaputt), dann holte sie niemand nach — auch nicht das Zweitgerät der
 * Gründerin, das dem Umzug längst gefolgt war. Sie schriebe dort in der neuen
 * Gruppe, während die Mitglieder in der alten sitzen: der gespaltene Zustand,
 * den es nicht geben darf (**P5**), dauerhaft und ohne Heilung.
 *
 * WARUM DAS NICHT DERSELBE FALL IST WIE BEIM UMZUG. Dort ist die geräte-genaue
 * Enge der Riegel gegen den Doppel-Umzug: jedes Gerät würfelte sonst eine EIGENE
 * Kennung, und danach stünden zwei gebundene Gruppen da, wo eine sein soll.
 * Angekündigt wird dagegen nichts gewürfelt — das Ziel steht schon fest. Zwei
 * Geräte, die dieselbe Gruppe ankündigen, schicken dieselbe Einladung auf
 * dieselbe Kennung; beim Empfänger ist das folgenlos. **Genau diese Doppelung
 * IST die Reparatur:** ein einziger Ankündiger wäre wieder ein Gerät, dessen
 * Ausfall alles anhält.
 *
 * Es bleibt trotzdem eng. Nicht ankündigen darf: ein Mitglied, das einem FREMDEN
 * Umzug nur gefolgt ist (dort ist die Gründerin niemand von uns), und jedes
 * Gerät, das nicht zu meinem Konto gehört. Gefragt wird ausschließlich die
 * eigene Geräte-Liste (`loadOwnLinkedDeviceIds`) — NICHT der Personen-Index:
 * dessen Geräte-Listen kommen von Kontakten über den Draht, und danach kündigte
 * ich Gruppen an, die einem anderen Menschen gehören (**S17**). Auch eine
 * Gruppe, die es hier gar nicht mehr gibt (nach dem Umzug gelöscht), fällt
 * heraus: kein Spiegel, keine Gründerin, nichts anzukündigen.
 */
export function pendingGroupMoveAnnouncements(myDeviceId: string): GroupMoveResult[] {
  if (!myDeviceId) return [];
  const out: GroupMoveResult[] = [];
  for (const { from, to } of unannouncedGroupMoves()) {
    if (!ownFoundedGroup(to, myDeviceId)) continue;
    const meta = loadGroupMeta(to);
    if (!meta) continue;
    // Der Name kommt aus der LEBENDEN Gruppe, nicht aus einer Kopie im Buch: die
    // Umbenennung der alten Kennung soll den Namen tragen, den die Gruppe jetzt
    // hat, auch wenn sie zwischen Umzug und Ankündigung umbenannt wurde.
    out.push({ from, to, name: meta.name });
  }
  return out;
}

/**
 * Ist die Gründerin dieser Gruppe EINES MEINER EIGENEN Geräte?
 *
 * Zwei Quellen und nur diese zwei: ich selbst, und die Geräte-Liste meines
 * Kontos. Die Liste füllt der Geräte-Abgleich aus der Konto-Registry — ein
 * Gerät, das dort nicht steht, kommt nicht hinein („ein echtes Geister-Gerät
 * bleibt draußen", `device-sync.ts`). Der Personen-Index bleibt bewusst außen
 * vor: seine Geräte-Listen stammen von Kontakten und reisen über den Draht.
 *
 * Reicht das für eine gültige Ankündigung? Ja — der Anker in der Kennung ist der
 * Fingerabdruck des KONTO-Schlüssels, nicht des Geräts. Jedes meiner Geräte
 * kommt damit durch `isMyBoundGroup` und kann den Gründer-Nachweis für dieselbe
 * Gruppe ausstellen (`buildGroupFounderProof` signiert mit dem Konto-Schlüssel).
 * Beim Empfänger geht die Ankündigung ebenso auf — aber über die BERECHTIGUNG,
 * die mein Zweitgerät beilegt, nicht mehr über den Personen-Index (Grund (3) in
 * {@link mayAnnounceGroupMove}; der Index ist seit 1414bn draußen).
 */
function ownFoundedGroup(to: string, myDeviceId: string): boolean {
  const founder = loadGroupMembers(to).find((m) => m.role === "owner")?.deviceId ?? "";
  if (!founder) return false;
  if (founder === myDeviceId) return true;
  return loadOwnLinkedDeviceIds().includes(founder);
}

/**
 * Die Ankündigung ist raus — dieser Umzug ist auch nach außen fertig. NUR
 * aufrufen, wenn jeder Empfänger sie hat oder sie verlässlich in seiner Outbox
 * liegt. Ein zu früher Haken ist genau der stille Verlust, gegen den die zweite
 * Stufe im Buch steht.
 */
export function markGroupMoveAnnounced(from: string): void {
  finishGroupMoveAnnounce(from);
}

/**
 * DIE Frage, die über einen Umzug entscheidet — und zwar die vollständige:
 *
 *   **„Darf DIESER Absender MIR sagen, dass Gruppe X nach Gruppe Y umgezogen
 *   ist?"**
 *
 * Der Satz steht hier, weil er nirgends stand, und weil das der Grund für fünf
 * Runden war (1414bb): Es wurden nacheinander zwei benachbarte Fragen richtig
 * beantwortet, und keine von beiden war diese.
 *
 *  * *„Ist der Absender die Gründerin der alten Gruppe?"* — richtig, aber nur
 *    beantwortbar, wenn ich seine Geräte kenne; die geteilte Geräte-Liste reist
 *    ausschließlich zwischen 1:1-Kontakten (1414an).
 *  * *„Gehört die Gründerin der alten Gruppe zu dem Konto, dem die neue
 *    gehört?"* — auch richtig, sagt aber **nichts über den Absender**. Damit
 *    konnte jedes Mitglied eine echte Ankündigung nehmen, `movedFrom` auf eine
 *    ANDERE alte Gruppe derselben Gründerin umbiegen und bei einem Dritten
 *    deren Gruppe abräumen (Befund des Testers, 1414ay, **S17**).
 *
 * Beantwortet wird die Frage auf DREI Gründen — eine Frage, nicht drei Riegel.
 * Der dritte ist der allgemeine; die ersten beiden sind die Fälle, in denen ich
 * den Absender ohne jeden Nachweis schon als die Gründerin kenne:
 *
 *  1. Der Absender IST der Gründer-Eintrag (geräte-gleich). Die Absender-Kennung
 *     hängt an der Leitung, das ist nicht vorzutäuschen.
 *  2. Gründer-Eintrag und Absender sind BEIDE Geräte meines eigenen Kontos
 *     ({@link bothAreMyOwnDevices}) — meine Konto-Registry, nicht der Draht.
 *  3. Er legt die BERECHTIGUNG bei ({@link P2PGroupEvent.movedFromProof}): eine
 *     Konto-Unterschrift über genau diesen Umzug samt Ankündiger, plus den Beleg,
 *     dass das Gründer-Gerät zu demselben Konto gehört.
 *
 * Der Konto-Schlüssel kommt IMMER aus dem geprüften Gründer-Nachweis der neuen
 * Gruppe, nie aus dem rohen Paket: nur so ist es dasselbe Konto, dessen
 * Fingerabdruck in ihrer Kennung steckt.
 *
 * WAS HIER AUSDRÜCKLICH NICHT GEFRAGT WIRD: der Personen-Index
 * (`isSenderAccountBound`). Grund (2) stand bis 1414bn genau darauf, und damit
 * war die Frage oben über eine dritte Ecke wieder umgangen: der Index wird aus
 * den Geräte-Listen gebaut, die KONTAKTE über den Draht teilen, und ein Gerät,
 * das mir selbst noch nie eine Liste geschickt hat, wird ohne Widerspruch
 * einsortiert (`person-identity.ts`: das Veto verlangt `listedBy.has(dev)`).
 * Ein Kontakt konnte deshalb das Gerät der Gründerin in SEINE eigene Liste
 * schreiben — Kennung und Schlüssel stehen in jedem Gruppen-Paket — und danach
 * ihre Umzüge ankündigen. Der Tester hat das am ausgeführten Empfangs-Weg
 * gemessen (12 von 12 Läufen): Gruppe abgebaut, Verlauf in einer fremden
 * Gruppe, ohne eine einzige Unterschrift. **Eine Behauptung vom Draht ist keine
 * Berechtigung** (**S17**) — auch dann nicht, wenn sie von einem echten Kontakt
 * über einen echten Kanal kommt.
 *
 * Der Preis ist genannt und klein: eine App-Fassung, die die Berechtigung noch
 * nicht beilegt, erreicht mit einer Ankündigung von ihrem ZWEITGERÄT nur noch
 * Empfänger, für die Grund (1) gilt. Das ist dieselbe Restfläche wie bei einem
 * Alt-Sender ohne `movedFromProof` (Card 11.36, Restfläche 2) — zwei gleich
 * heißende Karten, kein Verlust. Gegen eine abgeräumte fremde Gruppe ist das
 * der sichere Ausgang (**G1**: Sicherheit vor Produkt).
 *
 * Dieselbe Wurzel liegt app-weit unter `senderPrivileged` und ist dort NICHT
 * geschlossen — das ist 1477 und eine andere Fläche.
 */
export async function mayAnnounceGroupMove(args: {
  /** Die alte Kennung, wie sie im Paket steht. */
  movedFrom: string;
  /** Die neue Kennung (das Ziel der Ankündigung). */
  newGroupId: string;
  /** Wer sendet — die an die Leitung gebundene Kennung. */
  senderDeviceId: string;
  /** Die Gründer-Einträge der ALTEN Gruppe in MEINEM Spiegel. */
  ownerDeviceIds: readonly string[];
  proof: P2PGroupEvent["movedFromProof"];
  /** Aus `verdict.proof` — der Schlüssel, dessen Anker in `newGroupId` steckt. */
  founderAccountKeyJwk: JsonWebKey | undefined;
}): Promise<boolean> {
  const { movedFrom, newGroupId, senderDeviceId, ownerDeviceIds, proof, founderAccountKeyJwk } = args;
  if (!movedFrom || !newGroupId || !senderDeviceId || ownerDeviceIds.length === 0) return false;

  // (1) + (2): Ich kenne den Absender selbst als die Gründerin.
  if (ownerDeviceIds.some((id) => id === senderDeviceId || bothAreMyOwnDevices(id, senderDeviceId))) return true;

  // (3) Die beigelegte Berechtigung. Ohne Konto-Schlüssel aus dem GEPRÜFTEN
  // Nachweis ist sie wertlos — dann ist die neue Gruppe gar nicht verankert.
  if (!proof || !founderAccountKeyJwk) return false;
  // Sie muss von GENAU diesem Umzug und GENAU diesem Absender sprechen. Beides
  // steht in der Unterschrift; hier wird nur abgeglichen, dass das Paket
  // dasselbe sagt — sonst prüfte man eine Unterschrift über etwas anderes.
  if (proof.movedFrom !== movedFrom || proof.announcer !== senderDeviceId) return false;
  if (!await verifyAnyIdentitySignature(
    founderAccountKeyJwk, proof.signature, groupMoveCanonical(newGroupId, movedFrom, senderDeviceId),
  )) return false;
  // Und das Gründer-Gerät der ALTEN Gruppe muss zu demselben Konto gehören.
  // Das kann nur jenes Gerät selbst unterschrieben haben — ein Konto kann sich
  // fremde Geräte nicht zuschreiben.
  const owner = proof.owner;
  if (!owner || !ownerDeviceIds.includes(owner.deviceId)) return false;
  return await verifyAccountKeyCertificate({
    deviceId: owner.deviceId,
    identityPublicKeyJwk: owner.publicKeyJwk,
    accountKeyJwk: founderAccountKeyJwk,
    accountKeyCert: owner.accountKeyCert,
  });
}

/**
 * Gehören Gründer-Eintrag UND Absender beide zu MEINEM eigenen Konto?
 *
 * Das ist der Rest von Grund (2), nachdem der Personen-Index herausgefallen ist
 * (1414bn). Die Quelle ist dieselbe wie beim Ankündigen ({@link
 * pendingGroupMoveAnnouncements}): die Geräte-Liste meines Kontos, die der
 * Geräte-Abgleich aus der Konto-Registry füllt. Sie ist nichts, was mir jemand
 * über den Draht behaupten kann — ein Geräte-Eintrag entsteht nur, wenn das
 * Gerät in der Registry meines Kontos steht (`device-sync.ts`,
 * `seedKnownDevices`; 2943: das Lernen aus eingehenden Frames ist entfallen).
 *
 * Gebraucht wird er, wenn ich mehr als zwei Geräte habe: Gerät A zieht um, B
 * folgt über den Abgleich und kündigt an, C hat die alte Gruppe noch mit A als
 * Gründer-Eintrag. Kann B die Berechtigung nicht bauen (keine Beglaubigung von
 * A zur Hand), trägt nur dieser Grund. Mein eigenes Gerät steht nicht in der
 * Liste, es muss auch nicht: von mir selbst empfange ich nichts, und eine
 * Gruppe, deren Gründer-Eintrag DIESES Gerät ist, habe ich selbst umgezogen —
 * ihr Spiegel ist dann längst weg. Fehlt der Grund doch einmal, ist die Folge
 * eine nicht angenommene Ankündigung, nicht eine angenommene fremde.
 */
function bothAreMyOwnDevices(ownerDeviceId: string, senderDeviceId: string): boolean {
  if (!ownerDeviceId || !senderDeviceId) return false;
  const own = new Set(loadOwnLinkedDeviceIds());
  return own.has(ownerDeviceId) && own.has(senderDeviceId);
}

/**
 * Die kanonische Form, die unterschrieben wird. Mit eigener Sorten-Marke, damit
 * eine Konto-Unterschrift von hier nirgends sonst als etwas anderes durchgeht.
 */
function groupMoveCanonical(newGroupId: string, movedFrom: string, announcer: string): string {
  return JSON.stringify({ v: 1, t: "group_move", group_id: newGroupId, moved_from: movedFrom, announcer });
}

/**
 * Die Berechtigung bauen — beim Ankündigen eines eigenen Umzugs.
 *
 * Leer, wenn etwas fehlt (kein Konto-Schlüssel, das Gründer-Gerät steht nicht in
 * meiner Konto-Liste oder hat keine Beglaubigung). Dann geht die Einladung ohne
 * sie raus und es bleibt bei den Gründen (1) und (2) — keine Einladung wäre
 * schlimmer als eine, die nur der binden kann, der die Geräte ohnehin kennt.
 */
export async function buildGroupMoveProof(args: {
  movedFrom: string;
  newGroupId: string;
  announcer: string;
  ownerDeviceId: string;
}): Promise<P2PGroupEvent["movedFromProof"]> {
  const { movedFrom, newGroupId, announcer, ownerDeviceId } = args;
  if (!movedFrom || !newGroupId || !announcer || !ownerDeviceId) return undefined;
  const entry = getAccountRoster().find((d) => d.deviceId === ownerDeviceId);
  if (!entry?.publicKeyJwk || !entry.accountKeyCert) return undefined;
  const signature = await signWithAccountKey(groupMoveCanonical(newGroupId, movedFrom, announcer));
  if (!signature) return undefined;
  return {
    movedFrom,
    announcer,
    signature,
    owner: { deviceId: ownerDeviceId, publicKeyJwk: entry.publicKeyJwk, accountKeyCert: entry.accountKeyCert },
  };
}

/**
 * Eine GEMERKTE Gruppen-Kennung auf den Stand von jetzt bringen.
 *
 * Der Umzug schreibt dreizehn Töpfe um — aber nur, was im Speicher liegt. Eine
 * Kennung, die sich jemand nebenher gemerkt hat (ein Merker im Bildschirm-
 * Zustand, ein Rückweg, ein Sprungziel), geht dabei NICHT mit: sie ist zum
 * Zeitpunkt des Umzugs niemandem bekannt. Zieht die Gruppe zwischen Merken und
 * Benutzen um, zeigt der Merker ins Leere — die Karte gibt es unter dieser
 * Kennung nicht mehr, und was daran hing, passiert schlicht nicht.
 *
 * Wer eine Kennung über eine Zeitspanne hinweg festhält, fragt hier nach, bevor
 * er sie benutzt. Der Wegweiser im Buch steht dauerhaft, die Antwort ist also
 * auch Tage später noch richtig; und eine Kennung, die nie umgezogen ist, kommt
 * unverändert zurück. Eine Kette gibt es nicht — umziehen kann nur eine
 * UNGEBUNDENE Kennung, und das Ziel ist immer eine gebundene.
 *
 * (Aufgefallen am Rückweg aus dem Alltag in den Kreis, 11.29: `App.tsx` merkt
 * sich die Gruppen-Karte, auf die es nach dem Anlegen zurückgeht.)
 */
export function currentGroupId(id: string): string {
  return (id && groupMovedTo(id)) || id;
}

/**
 * Die Kennungen der alten Sorte, in denen ich die Gründerin bin — KONTO-WEIT.
 *
 * Bis 1450 stand hier `isGroupOwner`, ein Zeichen-für-Zeichen-Vergleich gegen
 * die Geräte-Kennung im Mitglieds-Eintrag. Diese Enge war der Riegel gegen den
 * Doppel-Umzug: gewürfelt hätte jedes Gerät der Gründerin eine EIGENE neue
 * Kennung erzeugt. Sie kostete aber genau den Fall, um den es geht — wer sein
 * Handy ersetzte, konnte seine eigene Bestandsgruppe nie mehr umziehen und
 * behielt ihren Phantom-Bootstrap dauerhaft, obwohl sein Konto jederzeit eine
 * gültige gebundene Kennung erzeugen könnte.
 *
 * Der Riegel ist jetzt ein anderer und ein besserer: die Ziel-Kennung wird
 * ABGELEITET ({@link deriveBoundGroupIdFor}), also kommen alle Geräte des Kontos
 * auf dieselbe. Zwei Geräte, die dieselbe Gruppe umziehen, landen damit auf
 * EINER Kennung — dieselbe Zusage, die die Wiederaufnahme eines abgebrochenen
 * Umzugs im Buch schon hält („die erste Ziel-Kennung gewinnt"), nur eine Ebene
 * höher: sie gilt jetzt auch zwischen Geräten, die einander nie sehen.
 *
 * Wer die Ableitung wieder durch ein Würfeln ersetzt, muss diese Zeile im selben
 * Zug wieder eng machen — sonst steht die Gruppe danach doppelt da.
 */
async function ownUnboundGroupIds(myDeviceId: string): Promise<string[]> {
  const out: string[] = [];
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(localStorage.getItem("aregoland_group_members") ?? "{}") as Record<string, unknown>;
  } catch {
    return out;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const id of Object.keys(raw)) {
    if (!isGroupRoomId(id) || isBoundGroupId(id)) continue;
    if (groupMovedTo(id)) continue; // steht schon im Buch — Teil (1) hat ihn
    // Eine System-Gruppe (geschützter Raum) wird nicht umgezogen, sondern
    // abgebaut (`safe-space.ts`). Ein Umzug hielte sie nur am Leben.
    if (loadGroupMeta(id)?.system) continue;
    // 3301 (H5c): a profile's group never moves — the new id is derived from
    // the PAGE's account key and would tie the profile's group to the page.
    if (kreisIdentityId(id) !== null || kreisDeviceId(id) === null) continue;
    // Konto-weit: der Anker-Zweig greift bei einer alten Kennung nie (sie trägt
    // keinen), es bleibt der Mitglieds-Eintrag gegen die Geräte MEINES Kontos.
    if (!(await groupOwnership(id, myDeviceId)).mine) continue;
    // 2950e: a second owner beside me came from the wire — no move on its own.
    if (namesForeignOwner(id, myDeviceId)) continue;
    out.push(id);
  }
  return out;
}

/**
 * Den Folge-Haken für den Geräte-Abgleich setzen. Gehört in die Sync-Init-Kette
 * (App-Start) VOR `initGroupSync()` — sonst käme eine früh eintreffende Gruppe
 * mit `movedFrom` an, ohne dass jemand ihr folgt, und der Bestand dieses Geräts
 * bliebe unter der alten Kennung liegen.
 */
export function initGroupMoveFollow(): void {
  setGroupMoveFollowHook(followGroupMove);
}
