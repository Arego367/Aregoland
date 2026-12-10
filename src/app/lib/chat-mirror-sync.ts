/**
 * Chat-Spiegel — Device-Sync (Aufgabe 506, Multi-Device Phase 4c).
 *
 * Spiegelt jede gesendete/empfangene 1:1- (und Gruppen-) Nachricht E2E zwischen den
 * EIGENEN verknüpften Geräten desselben EUDI-Hash über den `device-sync.ts`-Kanal.
 * Ziel (Aras): „ich schreibe vom PC" / „der Anruf kam aufs Handy" — die Unterhaltung
 * erscheint auf ALLEN eigenen Geräten, nicht nur auf dem Gerät, das die P2P-Nachricht
 * zufällig bekam oder sendete.
 *
 * Server speichert NICHTS: der Spiegel läuft als E2E-verschlüsseltes device-sync-
 * Paket rein P2P über das Relay; es entsteht KEIN Server-Index der Nachrichten.
 * Best-effort — ein gerade offline gewesenes Schwestergerät holt fehlende
 * Nachrichten beim nächsten Treffen über `chat_messages_snapshot` nach (gedeckelt,
 * ohne Datei-Bytes — die holt die Blase selbst, siehe unten).
 *
 * KANONISCHE Room-ID: gespiegelt wird unter der kanonischen Room-ID (alle Geräte
 * eines Kontakts bündeln sich in EINE Unterhaltung, resolveCanonicalRoomId / 506h),
 * damit verschiedene eigene Geräte nicht in verschiedene Buckets spiegeln.
 *
 * Entdopplung über `message.id` (msgId, wie 454n): trifft ein gespiegelter Eintrag
 * ein, der lokal schon steht, wird er ignoriert; sonst angehängt, gespeichert und
 * ein `aregoland-chat-history-changed`-Event gefeuert (offener Chat / MiniChat laden
 * nach). Da Phase 4b (506k) eingehende Nachrichten ohnehin per Fan-out an alle
 * eigenen Geräte schickt, ist der Spiegel vor allem für (a) EIGENE gesendete
 * Nachrichten (die der Kontakt nicht an meine anderen Geräte zurückschickt) und
 * (b) Backfill eines Geräts, das beim Live-Austausch offline war.
 *
 * Größe/Kosten (EISERNE REGEL): die Live-Spiegel-Nachricht trägt die volle
 * Nachricht inkl. Datei-Bytes; Datei-Spiegel werden aber NICHT in der persistenten
 * Outbox gepuffert (device-sync-outbox.isTransient) — sie laufen rein live. Der
 * Snapshot trägt NIE Datei-Bytes, bleibt also klein: Medien-Einträge reisen dort
 * nur mit ihrer `mediaId` (1830). Vorher fehlten sie ganz, weil drüben eine
 * leere Blase gestanden hätte; seit dem Rückholweg ohne Nest sagt die Blase, auf
 * welchem eigenen Gerät die Bytes liegen, und holt sie von dort
 * (`media-holders.ts`, `media-retrieval.ts`).
 *
 * MEDIEN-BYTES REISEN, DIE ID BLEIBT: seit die Bytes im Medien-Speicher liegen
 * (`chat-media.ts`), trägt die Nachricht im Verlauf nur noch die `mediaId` — und
 * die zeigt in den Speicher DIESES Geräts. Gespiegelt weitergereicht wäre sie
 * drüben ein Verweis ins Leere (leere Bild-Blase). Darum werden die Bytes beim
 * Spiegeln wieder angehängt (`resolveMediaDataUrl`) und drüben unter DERSELBEN Id
 * abgelegt (`internalizeMedia`). Gespeichert wird auf beiden Seiten nur die Id;
 * die Bytes sind nur auf der Leitung dabei, genau wie beim P2P-Empfang vom
 * Kontakt.
 *
 * GROSSE DATEIEN reisen hier NICHT mit: sie liegen roh als Blob im Medien-
 * Speicher (kein DataURL-Text), und eine 1-TB-Datei als eine Zeichenkette durch
 * den Spiegel zu schieben wäre genau die Grenze, die im Chat gerade gefallen
 * ist. `resolveMediaDataUrl` liefert dafür `null` — die Nachricht wird OHNE
 * Bytes gespiegelt (Text, Zeit und Verlauf stimmen drüben). Die Bytes holt die
 * Blase dort auf Antippen von einem eigenen Gerät, das sie hat (1830).
 *
 * 3882c: the record rules — what is new to a history, the merge by id, the
 * snapshot of the newest 50 without bytes — run in the core (card 4,
 * `core/src/cards/people/history.rs`). Here: the pot, the media bytes, the
 * room's localisation (rosters, children, canonical rooms), the previews.
 */

import { definePot, potTravels, registerSyncPot, syncUpsert, type SyncPotSpec } from "@/app/lib/sync-engine";
import { hasMedia, resolveMediaDataUrl, internalizeMedia, fillMissingChatMedia } from "@/app/lib/chat-media";
import {
  loadHistory,
  mergeMirroredMessage,
  listHistoryRoomIds,
  applyMirroredChatPreview,
  applyBackfilledChatPreview,
  isPersistableRoom,
  setHistoryMirror,
  type StoredMessage,
} from "@/app/lib/chats";
import { loadIdentity } from "@/app/auth/identity";
import { ownIdentityForRoom } from "@/app/lib/identities/haus-identity";
import { identityOwner, identityRoom, mirrorFill, mirrorLiveOnly, mirrorRoom, mirrorsMessage, type IdentitySide, type RoomPart } from "@/app/lib/chat-mirror-rules";
import { furtherIdentityOfDevice, readIdentityKeys } from "@/app/lib/identities/keys";
import { listIdentities } from "@/app/lib/identities/registry";
import { deriveRoomId } from "@/app/auth/share";
import { getAccountRoster } from "@/app/lib/account-devices";
import { findContactByDevice } from "@/app/lib/contact-device-rosters";
import { loadContacts } from "@/app/auth/contacts";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { resolveCanonicalRoomId } from "@/app/lib/app-helpers";
import i18n from "@/i18n/i18n";
import { peopleAsk } from "@/app/lib/core/people-core";

/** Topf-Name am gemeinsamen Daten-Verteiler. */
const POT_CHAT_MESSAGE = definePot<ChatMirrorItem>("chat_message");

/** Wire-Gestalt: Nachricht + kanonische Room-ID des Senders als Topf-Eintrag. */
interface ChatMirrorItem {
  roomId: string;
  message: StoredMessage;
  /**
   * 3301 (H5g): the further own identity the conversation belongs to (a
   * profile's 1:1) — the receiving device files it under that identity's
   * conversation, never under the page's with the same peer. Absent = the page's.
   */
  identityId?: string;
}

/** Kurzer Vorschau-Text für die Chat-/Menschen-Liste (analog use-p2p-handlers). */
function previewFor(msg: StoredMessage): string {
  // 2943 (I LOW 8): through the language files, not hard-coded German.
  if (msg.type === "image") return i18n.t("chat.messageText.image");
  if (msg.type === "audio") return i18n.t("chat.messageText.voice");
  if (msg.type === "file") return msg.fileName ?? i18n.t("chat.file.fallbackName");
  if (msg.type === "call") return i18n.t("chat.messageText.call");
  if (msg.type === "task_discussion_marker" && msg.relatedTaskTitle) {
    return `📋 ${msg.relatedTaskTitle}: ${msg.text}`;
  }
  return msg.text;
}

/**
 * Fügt einen gespiegelten Eintrag in den lokalen Verlauf ein (Entdopplung über
 * msgId). Gibt true zurück, wenn die Nachricht neu war (geschrieben wurde).
 */
/**
 * Übersetzt eine gespiegelte Room-ID auf die LOKALE Room-ID DIESES Geräts für
 * denselben Kontakt. Die Room-ID, unter der das sendende Schwestergerät spiegelt,
 * ist `deriveRoomId(senderGerät, kontaktGerät)` — sie enthält die Geräte-ID des
 * SENDERS, die sich je Gerät unterscheidet. Ohne Übersetzung läge die gespiegelte
 * Nachricht unter einer Room-ID, die dieses Gerät nie anzeigt (sein eigener Chat
 * mit dem Kontakt ist `deriveRoomId(meinGerät, kontaktGerät)`) — der Spiegel wäre
 * unsichtbar (Aras: „schreibe auf PC, sehe es nicht auf dem Handy"). Wir bestimmen
 * den Kontakt-Anteil der Room-ID (der Teil, der NICHT ein eigenes Konto-Gerät ist)
 * und bilden daraus die lokale (kanonische) Room-ID.
 */
function localizeMirroredRoomId(incomingRoomId: string): string {
  const me = loadIdentity()?.deviceId ?? null;
  // 5985h: whose room it is decides the core (`mirrorRoom`); here the facts are
  // read — the own roster, and per side what the contacts and children know.
  const sides = me && incomingRoomId.includes(":") ? incomingRoomId.split(":") : [];
  const contacts = sides.length ? loadContacts() : [];
  const children = sides.length ? loadLinkedChildren() : [];
  const parts: RoomPart[] = sides.map((p) => ({
    known: findContactByDevice(p) || null,
    contact: contacts.some((c) => c.deviceId === p),
    child: children.some((c) => c.childId === p),
  }));
  const own = sides.length ? getAccountRoster().map((d) => d.deviceId) : [];
  const plan = mirrorRoom(incomingRoomId, me, own, parts);
  if (plan.as === "canon") return resolveCanonicalRoomId(incomingRoomId, me!);
  if (plan.as === "contact") return resolveCanonicalRoomId(deriveRoomId(me!, plan.contact), me!);
  return incomingRoomId; // nicht auflösbar → unverändert ablegen
}

/** Steht diese msgId noch nicht im Verlauf? (Vorprüfung, siehe `applyUpsert`) */
function isNewInHistory(canonicalRoomId: string, msgId: string): boolean {
  return peopleAsk<boolean>("history", { q: "isNew", room: canonicalRoomId, id: JSON.stringify(msgId) ?? "null" });
}

function mergeMirrored(canonicalRoomId: string, message: StoredMessage): boolean {
  // NICHT weiterspiegeln: der Eintrag KOMMT von einem eigenen Gerät, und der
  // Verteiler trägt ihn nach dem Übernehmen selbst in seine Änderungs-Historie
  // (`applyIncomingUpsert` → `recordHistory`) — ein drittes Gerät bekommt ihn
  // also ohnehin. Ohne die Absage ginge jeder Spiegel-Eintrag ein zweites Mal
  // auf die Leitung und stünde doppelt in der Änderungs-Historie, deren Deckel
  // (4000) damit doppelt so schnell reißt.
  // 2013: „übernommen" nur, wenn der Verlauf die Nachricht jetzt wirklich hält.
  return mergeMirroredMessage(canonicalRoomId, message);
}

// ── Schreibseite (lokale Nachricht → an die eigenen Geräte spiegeln) ──────────

/**
 * Spiegelt eine soeben lokal gespeicherte Nachricht an die eigenen verknüpften
 * Geräte. Gerufen wird sie seit 1649 an EINER Stelle — vom Speicher-Punkt selbst
 * ({@link mirrorNewlyStored} am `setHistoryMirror`-Anschluss), für jede Nachricht,
 * die neu in einen Verlauf kommt. Vorher rief jeder Bildschirm sie einzeln, und
 * wer es vergaß, verlor die Nachricht für das andere Gerät still.
 * `canonicalRoomId` muss bereits kanonisch sein.
 *
 * Bei einer Medien-Nachricht werden die Bytes für die Reise wieder angehängt —
 * die `mediaId` allein wäre drüben wertlos (siehe Kopf). Das Nachladen aus dem
 * Medien-Speicher ist asynchron, das Spiegeln selbst bleibt „abschicken und
 * weiter": kein Aufrufer wartet darauf, und der Verlauf steht zu diesem
 * Zeitpunkt lokal schon. Die Reihenfolge darf dabei verrutschen — entdoppelt
 * wird über die msgId, sortiert über den Zeitstempel.
 */
export function mirrorChatMessage(canonicalRoomId: string, message: StoredMessage): void {
  if (!isPersistableRoom(canonicalRoomId)) return;
  // 3301 (H5g): a conversation of a further own identity travels too — tagged
  // with its identity, so the other device files it under that identity's
  // conversation (and a hidden identity's stays home, `homeMatcher`).
  const identityId = furtherIdentityOfRoom(canonicalRoomId);
  const tag = identityId ? { identityId } : {};
  if (!hasMedia(message)) {
    syncUpsert(POT_CHAT_MESSAGE, { roomId: canonicalRoomId, message, ...tag } satisfies ChatMirrorItem);
    return;
  }
  // Ohne Bytes wird die Nachricht trotzdem gespiegelt: die Blase bleibt drüben
  // leer, aber Text, Zeit und Verlauf stimmen — besser als sie ganz zu
  // verschlucken. `catch` gehört dazu: der Medien-Speicher WIRFT, wenn er nicht
  // aufgeht (anderer Tab hält die alte Fassung) — ohne das Fangen liefe das
  // Spiegeln nie und die Nachricht käme auf keinem eigenen Gerät an.
  void resolveMediaDataUrl(message)
    .catch(() => null)
    .then((dataUrl) => {
      syncUpsert(POT_CHAT_MESSAGE, {
        roomId: canonicalRoomId,
        message: dataUrl ? { ...message, fileData: dataUrl } : message,
        ...tag,
      } satisfies ChatMirrorItem);
    });
}

// ── Registrierung am Verteiler (idempotent) ──────────────────────────────────
//
// Insert-only-Topf, Entdopplung nach `message.id`. Voll-Stand: je Room die
// letzten {@link SNAPSHOT_PER_ROOM} Nachrichten OHNE Datei-Bytes — ein
// Medien-Eintrag reist nur mit seiner `mediaId`, die Bytes holt die Blase drüben
// selbst (1830). Bleibt klein. Ein Spiegel MIT Datei-Bytes läuft nur live (`volatileItem` → keine
// Outbox; eine 5-MB-Base64-Datei würde das localStorage-Kontingent sprengen).

let chatMirrorWired = false;

/**
 * Die Topf-Beschreibung, wie sie sich am Verteiler anmeldet. Benannt statt
 * inline, damit der Test die Empfangsseite (`applyUpsert`) direkt fahren kann —
 * der Verteiler gibt einen angemeldeten Topf nicht wieder heraus.
 */
export const chatMirrorPot: SyncPotSpec<ChatMirrorItem> = { // test seam (2943l)
  pot: POT_CHAT_MESSAGE,
  idOf: (item) => item.message?.id ?? "",
  updatedAtOf: (item) => item.message?.timestamp ?? "",
  // Medien-Nachrichten reisen NICHT über die Outbox: sie tragen für die Reise
  // die vollen Bytes (siehe `mirrorChatMessage`), und eine 5-MB-Base64-Datei
  // würde das localStorage-Kontingent der Outbox sprengen — sie laufen rein
  // live. Erkannt wird das an beidem: `mediaId` ist der Normalfall, `fileData`
  // der Bestand, den die Migration noch nicht angefasst hat.
  volatileItem: (item) => mirrorLiveOnly(item.message?.mediaId, !!item.message?.fileData),
  applyUpsert: async (item, ctx) => {
    const localRoomId = item.identityId
      ? localizeIdentityRoomId(item.roomId, item.identityId)
      : localizeMirroredRoomId(item.roomId);
    // ERST prüfen, ob die Nachricht überhaupt neu ist, DANN die Bytes ablegen.
    // Andersherum wäre jede Doppel-Zustellung ein Medium ohne Nachricht: eine
    // eingehende Datei erreicht ein Schwestergerät zweimal — direkt über den
    // Fan-out und noch einmal gespiegelt, beide mit derselben msgId. Der
    // Nachzügler fiele unten aus der Entdopplung, hätte seine Bytes aber schon
    // abgelegt. Auf die zeigt dann nie eine Nachricht: kein Löschen erwischt
    // sie (`clearChatLocal` kennt nur, was im Verlauf steht), und in die
    // Sicherung wandern sie trotzdem.
    if (!isNewInHistory(localRoomId, item.message.id)) {
      // Steht der Eintrag schon da, aber OHNE Bytes (kam als Voll-Stand oder als
      // große Datei), füllt ihn ein Spiegel, der die Bytes trägt (1830c). Das
      // ist keine neue Nachricht — der Verlauf bleibt unberührt.
      if (mirrorFill(isPersistableRoom(localRoomId), !!item.message.fileData)) {
        const existing = loadHistory(localRoomId).find((m) => m.id === item.message.id);
        await fillMissingChatMedia(existing, item.message, "direct");
      }
      return false;
    }
    const message = await internalizeMedia(item.message, "direct");
    // Zweite Prüfung: das `await` oben ist ein Spalt, in dem der Fan-out die
    // Nachricht eingetragen haben kann. Trifft sie GENAU dort ein, liegen ihre
    // Bytes schon und werden hier doch nicht gebraucht — das bleibt ein enges
    // Rest-Fenster, in dem eine Waise entsteht. Vor der Vorprüfung oben war das
    // der Normalfall bei jeder Doppel-Zustellung, jetzt ein Zufallstreffer.
    // `mergeMirrored` bleibt synchron: läge ein `await` zwischen seinem Laden
    // und Speichern, überschrieben sich zwei gleichzeitige Spiegel-Einträge
    // gegenseitig.
    if (!mergeMirrored(localRoomId, message)) return false;
    // Backfill (Voll-/Delta-Stand) bumpt eine BESTEHENDE Zeile nicht — alte
    // Unterhaltungen springen sonst „nach oben". Nur live bumpen.
    //
    // 2098au: Eine FEHLENDE Zeile ist davon nicht gemeint — sie kann nicht
    // springen. Genau die fehlt nach dem Weg zurück, und in Menschen steht dann
    // „—", obwohl die Nachricht darunter lesbar ist. Der Backfill legt sie
    // darum an, mit der Zeit der Nachricht selbst statt mit `Date.now()`; eine
    // bestehende Zeile lässt `applyBackfilledChatPreview` in Ruhe.
    if (ctx.live) applyMirroredChatPreview(localRoomId, previewFor(message), item.identityId);
    else applyBackfilledChatPreview(localRoomId, previewFor(message), Date.parse(message.timestamp) || 0, item.identityId);
    window.dispatchEvent(
      new CustomEvent("aregoland-chat-history-changed", {
        detail: { roomId: localRoomId },
      }),
    );
    return true;
  },
  applyRemove: () => false, // Spiegel ist Insert-only (kein Fern-Löschen)
  // Bestand mit Bytes IN der Nachricht (`fileData`, vor der Trennung) bleibt
  // draußen: ohne `mediaId` gäbe es drüben nichts, womit die Blase fragen könnte,
  // und mit den Bytes wäre der Stand nicht mehr klein. Je Room die letzten 50
  // (Größe/Kosten) — die Regel ist die des Kerns.
  readState: () => {
    // 3301 (H5g): a profile's conversation with its identity tag.
    const rooms = listHistoryRoomIds().map((roomId) => [roomId, furtherIdentityOfRoom(roomId)]);
    return JSON.parse(peopleAsk<string>("history", { q: "snapshot", rooms })) as ChatMirrorItem[];
  },
};

/**
 * Der Anschluss an den Speicher-Punkt (1649): JEDE Nachricht, die neu in einen
 * Verlauf geschrieben wird, geht von hier an die eigenen Geräte — 1:1 wie
 * Gruppe, gesendet wie empfangen, aus welchem Bildschirm auch immer.
 *
 * Vorher hing das an einem Effekt im `ChatScreen`, und der stieg an einem
 * `isPairRoom`-Riegel aus: eine im Kreis geschriebene Nachricht wurde nie
 * gespiegelt, ein im Kreis geteiltes Bild kam auf dem eigenen Zweitgerät
 * überhaupt nie an (der Voll-Stand trägt keine Bytes, der Live-Weg war zu).
 * Vier weitere Schreiber spiegelten gar nicht — siehe {@link setHistoryMirror}.
 *
 * KANONISCH: gespiegelt wird unter der kanonischen Room-Id. Für einen
 * Gruppen-Raum ist das die Kennung selbst (kein `:` → `resolveCanonicalRoomId`
 * gibt sie unverändert zurück); sie ist auf allen Geräten dieselbe, es gibt für
 * die Gruppe also nichts zu übersetzen.
 *
 * ANRUF-ZEILEN sind die eine Ausnahme, und zwar nur die eingehenden: ein Anruf
 * wird „aus Sicht des jeweiligen Geräts protokolliert" (`calls.ts`), und eine
 * verpasste Ansage protokolliert JEDES klingelnde Gerät für sich — mit eigener
 * Zufalls-Id. Gespiegelt stünde dieselbe verpasste Ansage auf jedem Gerät so oft
 * im Verlauf, wie das Konto Geräte hat. Die AUSGEHENDE Zeile entsteht nur auf
 * dem Gerät, von dem aus angerufen wurde, und reist wie bisher mit.
 */
function mirrorNewlyStored(roomId: string, message: StoredMessage): void {
  if (!mirrorsMessage(message.type, message.sender)) return;
  // 3301 (H5g): a profile's room keeps its own side (its canonical form is its own).
  const own = ownIdentityForRoom(roomId);
  mirrorChatMessage(resolveCanonicalRoomId(roomId, own?.deviceId ?? loadIdentity()?.deviceId), message);
}

/**
 * 3301 (H4c/H5g): the further own identity a pair room belongs to (a profile's
 * 1:1) — by its key here, or by the identity list for a room whose keys are
 * not here (a conversation that travelled to this device) — or null.
 */
function furtherIdentityOfRoom(roomId: string): string | null {
  // 5985h: the rule is the core's (`identityOwner`); here what each side is.
  const page = loadIdentity()?.deviceId ?? null;
  const parts = roomId.includes(":") ? roomId.split(":") : [];
  const list = parts.length ? listIdentities() : [];
  const sides: IdentitySide[] = parts.map((side) => ({
    further: furtherIdentityOfDevice(side) ?? null,
    listed: list.find((r) => r.deviceIds.includes(side))?.id ?? null,
  }));
  return identityOwner(roomId, page, sides);
}

/**
 * 3301 (H5g): where a profile's mirrored conversation lies on THIS device —
 * its room under this device's own id for the identity when its keys are here
 * (each device has its own key per identity, F3), else the room as it came
 * (read on this device, never spoken in: `ownIdentityForRoom` says null).
 */
function localizeIdentityRoomId(incomingRoomId: string, identityId: string): string {
  const mine = readIdentityKeys(identityId)?.deviceId ?? null;
  // 5985h: the peer is the core's (`identityRoom`).
  const record = mine ? listIdentities().find((r) => r.id === identityId) : undefined;
  const peer = identityRoom(incomingRoomId, mine, record?.deviceIds ?? []);
  return peer ? resolveCanonicalRoomId(deriveRoomId(mine!, peer), mine!) : incomingRoomId;
}

/**
 * Geht eine soeben abgelegte Nachricht von DIESEM Gerät an die eigenen weiteren
 * Geräte weiter?
 *
 * DIE FRAGE STELLT DIE EMPFANGS-QUITTUNG (1818, Card 0.81). Ein Absender hört
 * beim ersten Beleg auf zu senden und überlässt die übrigen Geräte des
 * Empfängers dessen eigenem Abgleich; belegen kann nur das empfangende Gerät,
 * dass es diesen Abgleich auch wirklich fährt. Zwei Gründe, aus denen es ihn
 * nicht fährt, stecken in {@link potTravels} — der Topf ist nicht angemeldet
 * (App noch nicht so weit), oder der Mensch hat „Bleibt nur auf diesem Gerät"
 * gesetzt und will genau das nicht.
 *
 * SIE STEHT HIER, WEIL DER TOPF-NAME HIER STEHT. Ein Aufrufer, der sie selbst
 * aus `definePot("chat_message")` zusammensetzte, hätte den zweiten Namen für
 * dieselbe Sache — und der läuft weg, sobald jemand den ersten anfasst
 * (**A20**).
 */
export function chatMirrorTravels(): boolean {
  return potTravels(POT_CHAT_MESSAGE);
}

export function initChatMirrorSync(): void {
  if (chatMirrorWired) return;
  chatMirrorWired = true;
  registerSyncPot(chatMirrorPot);
  setHistoryMirror(mirrorNewlyStored);
}
