/**
 * Aregoland — Haus-Daten vom eigenen Gerät räumen (Card 6.98).
 *
 * DIE EINE STELLE, an der ein Haus lokal verschwindet. Drei Verwender:
 *  1. Der Gründer, nachdem er sein Haus geschlossen hat.
 *  2. Ein Mitglied, das ein totes Haus aus seiner Liste nimmt.
 *  3. **Der Rausgeworfene**, sobald sein Gerät die unterschriebene
 *     Rauswurf-Mitteilung geprüft hat (`space-removal.ts`).
 *
 * WARUM EINE STELLE (S12): Vorher lag das Räumen als 100-Zeilen-Block mitten im
 * Haus-Bildschirm und kannte sieben von rund vierzig Haus-Töpfen. Was es nicht
 * kannte, blieb liegen — darunter die **Schlüssel** (Sender-Keys, MLS-Zustand,
 * Wolke-Ordner-Geheimnisse, Herunterlade-Schlüssel). Das ist der Unterschied
 * zwischen „die Daten sind weg" und „die Daten sind weg, aber jederzeit wieder
 * lesbar". Ein Riegel, den man an jedem neuen Topf einzeln nachziehen muss, wird
 * beim nächsten Topf vergessen; darum steht hier eine LISTE, die jeder sieht, der
 * einen Topf anlegt.
 *
 * DIE KANAL-FALLE: Nur der globale Kanal trägt die Haus-ID in seiner eigenen ID
 * (`ch-global-<spaceId>`), jeder weitere heißt `ch-<zufall>`. Ein Räumen, das
 * Kanal-Töpfe über „Schlüssel enthält die Haus-ID" sucht, erwischt darum genau
 * einen Kanal und lässt alle anderen stehen. Deshalb nimmt dieses Modul den
 * HAUS-STAND entgegen und löst Kanäle und Räume daraus auf, bevor es das Haus
 * selbst wegwirft.
 *
 * KEIN FERN-LÖSCHBEFEHL. Dieses Modul räumt immer nur das EIGENE Gerät und wird
 * nie über ein Paket von außen ausgelöst — der Rauswurf-Pfad prüft erst die
 * Unterschrift (`verifySpaceRemoval`) und zieht das Räumen als eigene Folgerung.
 * Aras 1131q: ein Gerät löscht sich nie auf Zuruf.
 *
 * EHRLICH BLEIBEN (S7/S12): Das ist ein Wunsch, kein Riegel. Wer die App
 * verändert, behält seine Kopie; was E2E bei ihm angekommen ist, war bei ihm.
 * Für den ehrlichen Nutzer ist es trotzdem der Unterschied zwischen „raus" und
 * „raus, aber alles noch da" — nur darf daraus kein Versprechen an den Gründer
 * werden, das wir nicht halten können.
 */

import { leaveHausBinding } from '@/app/lib/identities/haus-identity';
import { deleteChatMedia } from "@/app/lib/chat-media";
import { forgetSpaceSubscription } from "@/app/lib/calendar-subscriptions";
import { clearSpaceImageRefs } from "@/app/lib/space-image-refs";
import { forgetForcedSpaceAlIdNotice } from "@/app/lib/al-id-forced-notice";
import { clearSpaceAnchorFailure } from "@/app/lib/space-anchor-failure";
import { replaceCustomEmojis } from "@/app/lib/space-custom-emojis";
import { deleteMlsGroupRecord, listMlsGroupRecords } from "@/app/lib/mls/group-store";
import { forgetFolderKeysForSpace } from "@/app/lib/space-cloud-folder-key-cache";
import { dropVaultEntriesForSpace } from "@/app/lib/space-download-vault";
import { removeSpaceJoinWish } from "@/app/lib/space-join-guardian";
import { loadSpaces, saveSpaces, type Space } from "@/app/lib/spaces-domain";
import { forgetChannelRead } from "@/app/lib/space-chat-unread";
import { clearFounderGone } from "@/app/lib/space-founder-gone-status";
import { clearDraft } from "@/app/lib/drafts";
import { dropIncoming } from "@/app/lib/file-chunk-store";
import { fileTransferId } from "@/app/lib/space-chat-files";
import { writeLocal, readLocal, dropLocal, listLocalKeys, localKey, movedLocalKey } from "@/app/lib/local-store";

/** Merker, damit der Haus-Abgleich ein geräumtes Haus nicht neu anlegt. */
export const DELETED_SPACES_KEY = localKey("aregoland_deleted_spaces", {
  travels: "server",
  how: "Der Grabstein entsteht erst, wenn der Server „gone“ bestätigt hat; jedes Gerät fragt den Server dafür selbst.",
});

/**
 * Töpfe, die EIN Objekt halten und darin nach Haus-ID schlüsseln
 * (`{ [spaceId]: … }`). Geräumt wird die eine Eigenschaft.
 */
const MAPS_BY_SPACE_ID = [
  "aregoland_space_appearance",
  "aregoland_space_versions",
  "aregoland_space_wake_cursor",
  "aregoland_space_look_off",
  "aregoland_space_heartbeats",
  "aregoland_space_gone_action_mirror",
  "aregoland_space_anchor_claims",
  // 1197t: Das Nachweis-Buch der Rauswürfe. Stand vorher nur im Rauswurf-Pfad
  // (`forgetSpaceRemovals`) und blieb liegen, wenn der Gründer schloss oder ein
  // Mitglied ein totes Haus wegnahm — gegen die eigene „DIE EINE STELLE"-Linie.
  "aregoland_space_removal_proofs",
] as const;

/**
 * Töpfe, deren Schlüssel die Haus-ID ANHÄNGT (`<prefix><spaceId>`). Geräumt wird
 * der ganze Eintrag.
 *
 * VORSICHT — hier gehört nur herein, was WIRKLICH nach Haus-ID schlüsselt. Jede
 * Zeile ist am Schreiber nachzusehen, nicht am Namen: `aregoland_room_tasks_`,
 * `_comments_` und `_templates_` tun es (`room-tasks.ts`, `room-task-templates.ts`),
 * die Warteschlange `aregoland_room_tasks_pending_` sah genauso aus und tut es
 * NICHT — sie steht darum unten bei {@link PREFIXED_RECORD_LISTS}. Ein Eintrag,
 * der hier falsch steht, löscht einen Schlüssel, den es nie gab: kein Fehler,
 * keine Spur, und der Topf bleibt liegen (Befund 1197n).
 */
const KEYS_WITH_SPACE_SUFFIX = [
  "aregoland_space_tiles_",
  "aregoland_room_tasks_",
  "aregoland_room_task_comments_",
  "aregoland_room_task_templates_",
  "aregoland_room_task_tombstones_",
  // 3400u: the public events last handed to the node (`space-site-node.ts`).
  "aregoland_site_node_events_",
] as const;

/**
 * Töpfe, die auf VIELE Schlüssel verteilt sind, deren Schlüssel aber NICHTS mit
 * dem Haus zu tun hat — das Haus steht als Feld in den Datensätzen. Geräumt wird
 * je Schlüssel eintragsweise; leergeräumte Schlüssel fallen ganz weg.
 *
 * Der eine Fall heute ist die Warteschlange der Raum-Aufgaben: sie ist nach dem
 * P2P-PAAR-RAUM geschlüsselt (`<meineID>:<PeerID>`, `deriveRoomId`), nicht nach
 * dem Haus — jeder Peer hat einen Schlüssel, und darin liegen die noch nicht
 * zugestellten Pakete ALLER gemeinsamen Häuser. Den ganzen Schlüssel zu löschen
 * wäre darum falsch: es risse die Pakete der anderen Häuser desselben Peers mit.
 */
const PREFIXED_RECORD_LISTS = [
  "aregoland_room_tasks_pending_",
] as const;

/**
 * Töpfe, deren Schlüssel mit `<prefix>:<spaceId>` BEGINNT und dahinter noch
 * etwas trägt (Ordner-ID). Geräumt wird jeder passende Eintrag.
 */
const KEY_PREFIXES_WITH_SPACE = [
  "aregoland_space_delegation",
  "aregoland_space_folder_share",
] as const;

/**
 * Töpfe, die eine LISTE von Datensätzen halten, in denen die Haus-ID als Feld
 * steht. Geräumt werden die Datensätze dieses Hauses; die anderen Häuser bleiben.
 * Zwei Schreibweisen, weil beide im Bestand vorkommen.
 */
const RECORD_LISTS_WITH_SPACE_FIELD = [
  "aregoland_space_index_files",
  "aregoland_space_index_folders",
  "aregoland_space_index_versions",
  "aregoland_space_index_tags",
  "aregoland_space_index_settings",
  "aregoland_space_index_delete_requests",
  "aregoland_space_index_downloads",
  "aregoland_space_index_deletions",
  "aregoland_space_room_rights",
  "aregoland_space_room_rights_revoked",
  "aregoland_space_download_keys",
  "aregoland_space_download_grants",
  "aregoland_space_download_entitlements",
  "aregoland_space_download_account_keys",
  "aregoland_space_cloud_folder_secrets",
  // 1197t: die vier, die keiner Haus-Namenskonvention folgen und darum lange
  // niemandem auffielen — Stundenplan, Abwesenheiten, Buchungs-Vorlagen und die
  // eigene offene Beitritts-Anfrage.
  "aregoland_timetable_entries",
  "aregoland_absence_statuses",
  "aregoland_booking_templates",
  "aregoland_pending_join_requests",
  // Die zurückgehaltene Beitritts-Zusage (Card 6.7). Sie trägt Haus-Name,
  // Beschreibung, Gründer-Name und den versiegelten Blob — also INHALT, und der
  // geht nach Card 6.98 weg. Ein Grabstein ist sie nicht: nach dem Räumen hält
  // sie das Haus nicht draußen (das tut `aregoland_deleted_spaces`) und belegt
  // niemandem etwas. Im Regelfall hat die Zustimmung sie längst herausgenommen;
  // liegen bleibt sie, wenn die Zustimmung nie greift — beim Wechsel auf FSK 12
  // (987 verwirft sie dann) oder wenn ein Fremder eine Zusage für ein
  // gewünschtes Haus eingelegt hat, die nie eingelöst wird.
  "aregoland_held_join_responses",
  // 3400cw: the founder's page blocks (`space-site-store.ts`, `<house>|<block>`).
  "aregoland_house_site",
] as const;

/**
 * Töpfe, die EIN Objekt halten, dessen EINTRAGS-Schlüssel mit der Haus-ID
 * beginnt (`<spaceId>:<etwas>`). Geräumt wird jeder passende Eintrag.
 */
const MAPS_WITH_SPACE_PREFIXED_ENTRY_KEYS = [
  "aregoland_succession_notices",
] as const;

/**
 * Read through the local-store shelf: a state that the full storage refused
 * lives only there, and reading `localStorage` directly would purge the OLD
 * state and then write it back over the newer one.
 */
function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = readLocal(key);
    if (raw === null) return fallback;
    const parsed = JSON.parse(raw) as T;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * Einen FREMDEN Haus-Topf zurücklegen, aus dem gerade die Einträge dieses Hauses
 * genommen wurden (1685). Die Schlüssel gehören den Dateien, die sie anlegen, und
 * dort steht auch, ob sie reisen; hier wird nur weniger zurückgelegt, als da war.
 */
function writeJson(key: string, value: unknown): void {
  writeLocal(movedLocalKey(key), JSON.stringify(value));
}

/**
 * Ein Datensatz gehört zu diesem Haus. Beide Schreibweisen (`space_id` vom Draht,
 * `spaceId` aus dem App-Modell) — ein Topf, der die falsche prüft, räumt nichts.
 */
function belongsToSpace(record: unknown, spaceId: string): boolean {
  if (!record || typeof record !== "object") return false;
  const r = record as { space_id?: unknown; spaceId?: unknown };
  return r.space_id === spaceId || r.spaceId === spaceId;
}

/**
 * All keys starting with `prefix` — a copy (we delete while iterating), and
 * including keys that only sit on the local-store shelf: a raw walk over
 * `localStorage` would leave exactly those standing.
 */
function storageKeysWithPrefix(prefix: string): string[] {
  return listLocalKeys(prefix);
}

/**
 * Kanal-IDs dieses Hauses — aus dem Haus-Stand, NICHT aus den Speicher-Schlüsseln
 * (siehe „Kanal-Falle" am Modul-Kopf). Räume tragen ihre Kanäle verschachtelt.
 */
function channelIdsOf(space: Space | null | undefined): string[] {
  const ids = new Set<string>();
  for (const c of space?.channels ?? []) if (c?.id) ids.add(c.id);
  for (const r of space?.rooms ?? []) {
    for (const c of r?.channels ?? []) if (c?.id) ids.add(c.id);
  }
  return [...ids];
}

/** Raum-IDs dieses Hauses (verschachtelte Räume eingeschlossen). */
function roomIdsOf(space: Space | null | undefined): string[] {
  const ids = new Set<string>();
  const walk = (rooms: readonly { id?: string; rooms?: unknown }[] | undefined) => {
    for (const r of rooms ?? []) {
      if (r?.id) ids.add(r.id);
      walk(r?.rooms as readonly { id?: string; rooms?: unknown }[] | undefined);
    }
  };
  walk(space?.rooms as readonly { id?: string; rooms?: unknown }[] | undefined);
  return [...ids];
}

/**
 * Räumt die Kanal-gebundenen Töpfe: Verläufe (samt ausgelagerter Medien),
 * Lese-Stände, wartende Entschlüsselungen und die Sender-Schlüssel.
 *
 * Die Medien-Bytes liegen seit der Trennung im Medien-Speicher (IndexedDB), nicht
 * mehr im Verlauf. Wer nur den Verlauf löscht, lässt sie liegen — darum werden die
 * `mediaId`s VOR dem Löschen eingesammelt (wie in `clearChatLocal`).
 */
function purgeChannelPots(channelIds: readonly string[]): Promise<void> {
  if (channelIds.length === 0) return Promise.resolve();
  const channels = new Set(channelIds);

  const chats = readJson<Record<string, { id?: unknown; mediaId?: string; fileHash?: unknown }[]>>("aregoland_space_chats", {});
  const orphanedMediaIds: string[] = [];
  // Half-received large files of these channels (file-chunk-store, IndexedDB).
  const partialTransfers: string[] = [];
  let chatsTouched = false;
  if (chats && typeof chats === "object" && !Array.isArray(chats)) {
    for (const key of Object.keys(chats)) {
      if (!channels.has(key)) continue;
      const msgs = chats[key];
      if (Array.isArray(msgs)) {
        for (const m of msgs) {
          if (typeof m?.mediaId === "string" && m.mediaId) orphanedMediaIds.push(m.mediaId);
          if (typeof m?.id === "string" && typeof m?.fileHash === "string" && m.fileHash) {
            partialTransfers.push(fileTransferId(key, m.id));
          }
        }
      }
      delete chats[key];
      chatsTouched = true;
    }
    if (chatsTouched) writeJson("aregoland_space_chats", chats);
  }
  // Mit `catch`: der Medien-Speicher kann fehlen (privater Modus, kein
  // IndexedDB) oder vollaufen. Ohne den Fänger risse eine abgewiesene Zusage den
  // ganzen Lauf ab — und das Räumen wäre dann auf halbem Weg stehengeblieben.
  const byteJobs: Promise<void>[] = [];
  if (orphanedMediaIds.length) {
    byteJobs.push(deleteChatMedia(orphanedMediaIds).then(() => undefined, () => { /* Verlauf ist weg, die Bytes holt das Waisen-Aufräumen */ }));
  }
  for (const tid of partialTransfers) {
    byteJobs.push(dropIncoming(tid).catch(() => { /* the stale sweep catches it later */ }));
  }

  // Read marker AND gap marker in one call (the one place both live).
  forgetChannelRead(channelIds);
  // The started message of the channel (Support #91 drafts, key per channel).
  for (const channelId of channelIds) clearDraft(`space-chat:${channelId}`);

  for (const key of ["aregoland_space_chat_pending_decrypt", "aregoland_sender_keys"]) {
    const map = readJson<Record<string, unknown>>(key, {});
    let touched = false;
    for (const k of Object.keys(map)) {
      if (!channels.has(k)) continue;
      delete map[k];
      touched = true;
    }
    if (touched) writeJson(key, map);
  }

  // Empfangene Sender-Schlüssel liegen zwei Ebenen tief: Absender → Kanal.
  const received = readJson<Record<string, Record<string, unknown>>>("aregoland_received_sender_keys", {});
  let receivedTouched = false;
  for (const senderId of Object.keys(received)) {
    const perChannel = received[senderId];
    if (!perChannel || typeof perChannel !== "object") continue;
    for (const channelId of Object.keys(perChannel)) {
      if (!channels.has(channelId)) continue;
      delete perChannel[channelId];
      receivedTouched = true;
    }
    if (Object.keys(perChannel).length === 0) delete received[senderId];
  }
  if (receivedTouched) writeJson("aregoland_received_sender_keys", received);

  // Zusagen zu Datei-Anhängen sind mit `<channelId>|<msgId>` geschlüsselt
  // (`consentKey`, space-chat-files.ts). Matched by prefix per channel, not by
  // splitting: a split on the wrong separator never matched anything.
  const consent = readJson<Record<string, unknown>>("aregoland_space_file_consent", {});
  let consentTouched = false;
  for (const k of Object.keys(consent)) {
    // `:` as well, for entries of an older writer shape.
    if (!channelIds.some(c => k.startsWith(`${c}|`) || k.startsWith(`${c}:`))) continue;
    delete consent[k];
    consentTouched = true;
  }
  if (consentTouched) writeJson("aregoland_space_file_consent", consent);

  return Promise.all(byteJobs).then(() => undefined);
}

/**
 * Removes everything this device holds for ONE channel: history (with the
 * externalized media and half-received large files), own and received sender
 * keys, read and gap marker, draft, pending decrypts and file-download
 * consents. For deleting a channel or room: the house-wide purge resolves
 * channels from the CURRENT house state, so a channel that is already gone from
 * it would never be swept otherwise.
 *
 * Async because the media bytes live in IndexedDB; the localStorage part is
 * done synchronously before the first `await`. Never rejects.
 */
export async function purgeChannelData(channelId: string): Promise<void> {
  if (!channelId) return;
  try {
    await purgeChannelPots([channelId]);
  } catch (err) {
    console.warn("[space-purge] purging channel data failed", { channelId, err });
  }
}

/** Räumt die raum-gebundenen Töpfe (wartende MLS-Willkommen, Raum-Einstellungen). */
function purgeRoomPots(roomIds: readonly string[], spaceId: string): void {
  for (const roomId of roomIds) {
    dropLocal(`aregoland_mls_welcome_pending_${roomId}`);
  }
  // Die „schwebenden Räume" in Menschen sind nach Haus geschlüsselt.
  const floating = readJson<Record<string, unknown>>("aregoland_room_floating", {});
  if (spaceId in floating) {
    delete floating[spaceId];
    writeJson("aregoland_room_floating", floating);
  }
}

/**
 * Räumt ALLES, was dieses Gerät zu einem Haus hält — und nimmt es aus der Liste.
 *
 * `space` ist der Haus-Stand VOR dem Räumen; fehlt er, wird er aus dem Speicher
 * geholt. Ohne ihn lassen sich Kanäle und Räume nicht auflösen, und genau deren
 * Töpfe (Verläufe, Medien, Sender-Schlüssel) sind die wichtigsten.
 *
 * `keepDeletedMarker: false` lässt den Wiederanlege-Schutz weg — für den Fall,
 * dass das Haus gleich wieder aufgebaut werden soll. Standard ist `true`: ein
 * geräumtes Haus darf nicht über den nächsten Abgleich eines anderen Mitglieds
 * zurückkommen.
 */
export async function purgeSpaceData(
  spaceId: string,
  opts?: { space?: Space | null; keepDeletedMarker?: boolean },
): Promise<void> {
  if (!spaceId) return;

  const spaces = loadSpaces();
  const space = opts?.space ?? spaces.find(s => s.id === spaceId) ?? null;
  const channelIds = channelIdsOf(space);
  const roomIds = roomIdsOf(space);

  // 1. Das Haus selbst aus der Liste — zuerst, damit die Oberfläche sofort
  //    nachzieht (`saveSpaces` meldet die Änderung) und nichts mehr nachlädt.
  const remaining = spaces.filter(s => s.id !== spaceId);
  if (remaining.length !== spaces.length) saveSpaces(remaining);
  // 3301 (H1/F7): the Haus is gone from this device — left, removed, closed or
  // above the own level. Its binding goes; a profile left without any Haus
  // notes the day (`leftAt`) and stays until the person deletes it.
  leaveHausBinding(spaceId, space?.name);

  const order = readJson<string[]>("aregoland_spaces_order", []);
  if (Array.isArray(order) && order.includes(spaceId)) {
    writeJson("aregoland_spaces_order", order.filter(id => id !== spaceId));
  }

  // 1b. Wiederanlege-Schutz FIRST: if anything below throws, the house must not
  //     come back through another member's next sync half-purged.
  if (opts?.keepDeletedMarker !== false) {
    const blocked = readJson<string[]>(DELETED_SPACES_KEY, []);
    const list = Array.isArray(blocked) ? blocked : [];
    if (!list.includes(spaceId)) {
      writeLocal(DELETED_SPACES_KEY, JSON.stringify([...list, spaceId]));
    }
  }

  // 2. Kanäle und Räume — muss vor dem Vergessen des Haus-Stands laufen.
  //    The localStorage part runs synchronously; the byte part (IndexedDB) is
  //    awaited below together with the other IndexedDB pots.
  const channelBytes = purgeChannelPots(channelIds);
  purgeRoomPots(roomIds, spaceId);

  // 3. Die haus-geschlüsselten Töpfe.
  for (const key of MAPS_BY_SPACE_ID) {
    const map = readJson<Record<string, unknown>>(key, {});
    if (map && typeof map === "object" && spaceId in map) {
      delete map[spaceId];
      writeJson(key, map);
    }
  }
  for (const prefix of KEYS_WITH_SPACE_SUFFIX) {
    dropLocal(`${prefix}${spaceId}`);
  }
  // Eintragsweise, NICHT schlüsselweise: unter demselben Schlüssel liegen auch
  // die Pakete anderer Häuser desselben Peers (Begründung an der Tabelle).
  for (const prefix of PREFIXED_RECORD_LISTS) {
    for (const key of storageKeysWithPrefix(prefix)) {
      const list = readJson<unknown[]>(key, []);
      if (!Array.isArray(list)) continue;
      const kept = list.filter(r => !belongsToSpace(r, spaceId));
      if (kept.length === list.length) continue;
      if (kept.length === 0) {
        dropLocal(key);
      } else {
        writeJson(key, kept);
      }
    }
  }
  for (const prefix of KEY_PREFIXES_WITH_SPACE) {
    const start = `${prefix}:${spaceId}`;
    for (const key of storageKeysWithPrefix(start)) {
      if (key === start || key.startsWith(`${start}:`)) dropLocal(key);
    }
  }
  // Buchungs-ANFRAGEN tragen keine Haus-ID, nur `templateId` — das Haus ist
  // allein über die Vorlage erreichbar. Darum ZUERST, solange die Vorlagen noch
  // stehen: fallen sie vorher, bleiben die Anfragen (mit Nachrichtentext und
  // Absender) als Waisen liegen, die niemand mehr einem Haus zuordnen kann.
  {
    const templates = readJson<{ id?: unknown }[]>("aregoland_booking_templates", []);
    const ownIds = new Set(
      (Array.isArray(templates) ? templates : [])
        .filter(t => belongsToSpace(t, spaceId))
        .map(t => t?.id)
        .filter((id): id is string => typeof id === "string" && !!id),
    );
    if (ownIds.size) {
      const requests = readJson<{ templateId?: unknown }[]>("aregoland_booking_requests", []);
      if (Array.isArray(requests) && requests.length) {
        const kept = requests.filter(r => typeof r?.templateId !== "string" || !ownIds.has(r.templateId));
        if (kept.length !== requests.length) writeJson("aregoland_booking_requests", kept);
      }
    }
  }

  for (const key of MAPS_WITH_SPACE_PREFIXED_ENTRY_KEYS) {
    const map = readJson<Record<string, unknown>>(key, {});
    if (!map || typeof map !== "object") continue;
    const start = `${spaceId}:`;
    let touched = false;
    for (const k of Object.keys(map)) {
      if (!k.startsWith(start)) continue;
      delete map[k];
      touched = true;
    }
    if (touched) writeJson(key, map);
  }

  for (const key of RECORD_LISTS_WITH_SPACE_FIELD) {
    const list = readJson<unknown[]>(key, []);
    if (!Array.isArray(list) || list.length === 0) continue;
    const kept = list.filter(r => !belongsToSpace(r, spaceId));
    if (kept.length !== list.length) writeJson(key, kept);
  }

  // 4. Der „gesehen"-Merker der Meldungen ist nach MELDUNGS-ID geschlüsselt, nicht
  //    nach Haus — er lässt sich nur über den Haus-Stand auflösen.
  const reportIds = new Set((space?.reports ?? []).map(r => r?.id).filter((id): id is string => !!id));
  if (reportIds.size) {
    const seen = readJson<Record<string, unknown>>("aregoland_space_report_seen", {});
    let seenTouched = false;
    for (const id of Object.keys(seen)) {
      if (!reportIds.has(id)) continue;
      delete seen[id];
      seenTouched = true;
    }
    if (seenTouched) writeJson("aregoland_space_report_seen", seen);
  }

  // 5. Töpfe mit eigener Aufräum-Funktion (sie melden ihre Änderung weiter).
  replaceCustomEmojis(spaceId, []);
  clearSpaceImageRefs(spaceId);
  forgetForcedSpaceAlIdNotice(spaceId);
  // Der offene Anker-Fehlschlag. MUSS hier mit weg, und zwar gerade weil der
  // Hinweis sich bewusst nicht wegtippen lässt: er geht nur, wenn der Anker
  // durchgeht — und für ein geräumtes Haus geht er nie mehr durch. Bliebe er
  // liegen, stünde in der Liste für immer ein Haus, das es nicht mehr gibt,
  // ohne jeden Weg, es loszuwerden. „Bleibt stehen, bis er behoben ist" heißt
  // auch: nicht länger.
  clearSpaceAnchorFailure(spaceId);
  // Datensatz UND Termine — sonst holt der Kalender das Haus beim nächsten
  // Öffnen selbst zurück (1197t).
  forgetSpaceSubscription(spaceId);
  // Die offene Bitte eines Kindes an seine Verwalter. Sie trägt keinen Inhalt,
  // nur die Haus-Kennung — aber sie treibt eine Anzeige: die Haus-Suche setzt
  // auf jedes Haus mit offener Bitte „warte auf deinen Verwalter"
  // (`SpacesScreen`, `joinWishes`). Bleibt sie nach dem Räumen liegen, findet
  // ein Kind sein geschlossenes oder verlorenes Haus in der Suche wieder und
  // liest dort, dass es auf jemanden wartet, der längst nichts mehr entscheidet.
  // Über die eigene Funktion, nicht über die Topf-Listen oben: nur sie meldet
  // die Änderung weiter (`SPACE_JOIN_WISH_EVENT`), sonst stünde die Anzeige bis
  // zum nächsten Öffnen weiter da.
  removeSpaceJoinWish(spaceId);
  // The "house without founder" notice of this house — over its own function so
  // the display hears about it (`SPACE_FOUNDER_GONE_EVENT`).
  clearFounderGone(spaceId);

  // 6. Der MLS-Zustand liegt in der IndexedDB, nicht im localStorage — ohne ihn
  //    bliebe der Gruppen-Schlüssel des Hauses auf dem Gerät.
  try {
    for (const rec of await listMlsGroupRecords()) {
      if (rec?.spaceId === spaceId) await deleteMlsGroupRecord(rec.spaceId, rec.registrationId);
    }
  } catch { /* kein MLS-Speicher */ }
  // 1197t: Der Ordner-Schlüssel-Zwischenspeicher — ROHES AES-256-Material für die
  // Ordner der Haus-Wolke. Von allen Töpfen der wichtigste: bleibt er liegen, sind
  // die Dateien nicht weg, sondern nur zugedeckt.
  try { await forgetFolderKeysForSpace(spaceId); } catch { /* kein Speicher */ }
  // 1197t: Die gebundene Ablage. Der Geheimtext wäre ohne Schlüssel zwar zu, aber
  // Dateiname, Typ und Größe stehen im Klartext daneben — und ein Name ist Inhalt.
  try { await dropVaultEntriesForSpace(spaceId); } catch { /* kein Speicher */ }
  // Media bytes and half-received files of the channels (started in step 2).
  await channelBytes;
  // (The re-creation guard was set in step 1b, before anything could fail.)
}

/**
 * Nimmt den Wiederanlege-Schutz zurück. Nötig, wenn derselbe Mensch später
 * WIEDER in dasselbe Haus aufgenommen wird: ohne das bliebe das Haus für ihn für
 * immer unsichtbar, obwohl er drin ist.
 */
export function allowSpaceAgain(spaceId: string): void {
  if (!spaceId) return;
  const blocked = readJson<string[]>(DELETED_SPACES_KEY, []);
  if (!Array.isArray(blocked) || !blocked.includes(spaceId)) return;
  writeLocal(DELETED_SPACES_KEY, JSON.stringify(blocked.filter(id => id !== spaceId)));
}
