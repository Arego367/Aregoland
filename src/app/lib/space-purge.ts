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

import { keepLineOfLeftHouse } from '@/app/lib/house-line-left';
import { leaveHausBinding } from '@/app/lib/identities/haus-identity';
import { deleteChatMedia } from "@/app/lib/chat-media";
import { clearSpaceImageRefs } from "@/app/lib/space-image-refs";
import { forgetForcedSpaceAlIdNotice } from "@/app/lib/al-id-forced-notice";
import { forgetHouseRefusal } from "@/app/lib/house-refused";
import { clearSpaceAnchorFailure } from "@/app/lib/space-anchor-failure";
import { replaceCustomEmojis } from "@/app/lib/space-custom-emojis";
import { deleteMlsGroupRecord, listMlsGroupRecords } from "@/app/lib/mls/group-store";
import { forgetEpochSecretsForSpaces } from "@/app/lib/mls/cloud-exporter-cache";
import { forgetDelegationsForSpaces } from "@/app/lib/space-cloud-delegation-cache";
import { forgetFolderKeysForSpace } from "@/app/lib/space-cloud-folder-key-cache";
import { dropVaultEntriesForSpace } from "@/app/lib/space-download-vault";
import { removeSpaceJoinWish } from "@/app/lib/space-join-guardian";
import { loadSpaces, saveSpaces, type Space } from "@/app/lib/spaces-domain";
import { dispatchSpaceChatCleared } from "@/app/lib/space-chats";
import { forgetChannelRead } from "@/app/lib/space-chat-unread";
import { clearFounderGone } from "@/app/lib/space-founder-gone-status";
import { clearDraft } from "@/app/lib/drafts";
import { dropIncoming } from "@/app/lib/file-chunk-store";
import { fileTransferId } from "@/app/lib/space-chat-files";
import { writeLocal, readLocal, readLocalList, dropLocal, listLocalKeys, localKey, movedLocalKey } from "@/app/lib/local-store";
import { houseRoles, houseRolesAct, houseText } from "@/app/lib/core/house-core";
import { dropHouseOrdersOfSpace } from "@/app/lib/circle-pot";

// 4011g: WHICH stores a purge empties and WHAT it takes out of each — the
// tables of the house's pots (maps by house id, keys with the house id, the
// per-peer queue entry by entry, keys with `<prefix>:<house>`, record lists
// with a house field, entry maps, the booking requests through their
// templates, the report marks through the house's reports, the channels and
// rooms resolved from the house state) — and the re-creation guard are the
// core's (`core/src/cards/house/purge.rs`). Here stay the reads and writes
// through the store door (and its shelf), the house list and the binding, the
// stores with their own clearing functions and IndexedDB.
const T = houseText;

/** Merker, damit der Haus-Abgleich ein geräumtes Haus nicht neu anlegt. */
export const DELETED_SPACES_KEY = localKey("aregoland_deleted_spaces", {
  travels: "server",
  how: "Der Grabstein entsteht erst, wenn der Server „gone“ bestätigt hat; jedes Gerät fragt den Server dafür selbst.",
});

/** A purge's plan from the core: the writes and drops in the web's order, and what the web clears itself. */
interface PurgePlan {
  actions: ({ key: string; text: string; drop?: undefined } | { key: string; drop: true; text?: undefined })[];
  channelIds: string[];
  mediaIds: string[];
  transfers: [string, string][];
  /** The web threw at this point: the writes before it stand, then it raises. */
  throws?: "TypeError";
}

/**
 * The raw texts of the stores the core names, read through the local-store
 * shelf: a state that the full storage refused lives only there, and reading
 * `localStorage` directly would purge the OLD state and then write it back
 * over the newer one. The prefixes' keys are listed the same way (a raw walk
 * over `localStorage` would leave exactly the shelved ones standing).
 */
function readPots(spaceId?: string): { raws: Record<string, string | null>; listed: Record<string, string[]> } {
  const reads = houseRoles<{ keys: string[]; prefixes: string[] }>("purgeReads", { spaceId: T(spaceId) });
  const raws: Record<string, string | null> = {};
  for (const key of reads.keys) raws[key] = readLocal(key);
  const listed: Record<string, string[]> = {};
  for (const prefix of reads.prefixes) {
    listed[prefix] = listLocalKeys(prefix);
    for (const key of listed[prefix]) raws[key] = readLocal(key);
  }
  return { raws, listed };
}

/**
 * Lays the plan's writes and drops down. A FOREIGN house store from which this
 * house's entries were taken goes back under its owner's key (1685): the keys
 * belong to the files that create them, and there it says whether they travel.
 */
function applyPlan(plan: Pick<PurgePlan, "actions">): void {
  for (const a of plan.actions) {
    if (a.drop) dropLocal(a.key);
    else writeLocal(movedLocalKey(a.key), a.text);
  }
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
  const { raws } = readPots();
  const plan = houseRoles<PurgePlan>("purgeChannelPlan", { channelIds: T(channelIds), raws: T(raws) });
  applyPlan(plan);
  return channelEffects(plan);
}

/**
 * What the web clears itself for the plan's channels: read and gap marker in
 * one call, the started message (Support #91 drafts), and the bytes — the
 * media (IndexedDB) and the half-received large files (file-chunk-store).
 *
 * With `catch`: the media store can be missing (private mode, no IndexedDB)
 * or full. Without the catcher a refused promise would tear the whole run
 * down — and the purge would have stopped halfway.
 */
function channelEffects(plan: PurgePlan): Promise<void> {
  const byteJobs: Promise<void>[] = [];
  if (plan.mediaIds.length) {
    byteJobs.push(deleteChatMedia(plan.mediaIds).then(() => undefined, () => { /* Verlauf ist weg, die Bytes holt das Waisen-Aufräumen */ }));
  }
  for (const [channel, msgId] of plan.transfers) {
    byteJobs.push(dropIncoming(fileTransferId(channel, msgId)).catch(() => { /* the stale sweep catches it later */ }));
  }
  if (plan.channelIds.length) {
    forgetChannelRead(plan.channelIds);
    // 5530lc: an open chat takes these posts again should it see the channel again.
    for (const channelId of plan.channelIds) dispatchSpaceChatCleared(channelId);
    for (const channelId of plan.channelIds) clearDraft(`space-chat:${channelId}`);
  }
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

type PurgeAfterStep = "customEmojis" | "imageRefs" | "forcedAlIdNotice" | "anchorFailure" | "joinWish" | "founderGone" | "houseOrders" | "chatsUnreadable" | "mlsRecords" | "epochSecrets" | "folderKeys" | "delegations" | "vault";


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

  // 0. 5530w: where the house's node stands and as whom we spoke there — a
  //    leave or the house's death may still have to go out after all of this.
  try { keepLineOfLeftHouse(space); } catch (err) { console.warn("[space-purge] line not kept", err); }

  // 1. Das Haus selbst aus der Liste — zuerst, damit die Oberfläche sofort
  //    nachzieht (`saveSpaces` meldet die Änderung) und nichts mehr nachlädt.
  const remaining = spaces.filter(s => s.id !== spaceId);
  if (remaining.length !== spaces.length) saveSpaces(remaining);
  // 3301 (H1/F7): the Haus is gone from this device — left, removed, closed or
  // above the own level. Its binding goes; a profile left without any Haus
  // notes the day (`leftAt`) and stays until the person deletes it.
  leaveHausBinding(spaceId, space?.name);

  // 1b. Wiederanlege-Schutz FIRST: if anything below throws, the house must not
  //     come back through another member's next sync half-purged.
  // 5202g: whether the marker stays (yes unless asked not to) and what is cleared after the plan are the core's.
  const steps = houseRoles<{ markDeleted: boolean; after: PurgeAfterStep[] }>("purgeAfter", { keepDeletedMarker: T(opts?.keepDeletedMarker) });
  if (steps.markDeleted) houseRolesAct("markSpaceDeleted", { spaceId: T(spaceId) });

  // 2.–4. The house's stores, in the web's order: the list order, the channels
  //    and rooms (resolved from the house state — the channel trap), the maps,
  //    the keys, the record lists, the booking requests, the report marks.
  const { raws, listed } = readPots(spaceId);
  const plan = houseRoles<PurgePlan>("purgePlan", { spaceId: T(spaceId), space: T(space), raws: T(raws), listed: T(listed) });
  applyPlan(plan);
  const channelBytes = channelEffects(plan);
  if (plan.throws === "TypeError") throw new TypeError("A stored house record has a shape the code cannot read");

  /*
   * 5202g: what a purge clears beside the core's plan, by name; the order is the
   * core's (`purgeAfter`). The pots with their own cleaning function report
   * their change onward.
   */
  const PURGE_AFTER: Record<PurgeAfterStep, (spaceId: string) => void | Promise<void>> = {
    customEmojis: (spaceId) => { replaceCustomEmojis(spaceId, []); },
    imageRefs: (spaceId) => { clearSpaceImageRefs(spaceId); },
    forcedAlIdNotice: (spaceId) => { forgetForcedSpaceAlIdNotice(spaceId); forgetHouseRefusal(spaceId); },
    // Der offene Anker-Fehlschlag. MUSS hier mit weg, und zwar gerade weil der
    // Hinweis sich bewusst nicht wegtippen lässt: er geht nur, wenn der Anker
    // durchgeht — und für ein geräumtes Haus geht er nie mehr durch. Bliebe er
    // liegen, stünde in der Liste für immer ein Haus, das es nicht mehr gibt,
    // ohne jeden Weg, es loszuwerden. „Bleibt stehen, bis er behoben ist" heißt
    // auch: nicht länger.
    anchorFailure: (spaceId) => { clearSpaceAnchorFailure(spaceId); },
    // Die offene Bitte eines Kindes an seine Verwalter. Sie trägt keinen Inhalt,
    // nur die Haus-Kennung — aber sie treibt eine Anzeige: die Haus-Suche setzt
    // auf jedes Haus mit offener Bitte „warte auf deinen Verwalter"
    // (`SpacesScreen`, `joinWishes`). Bleibt sie nach dem Räumen liegen, findet
    // ein Kind sein geschlossenes oder verlorenes Haus in der Suche wieder und
    // liest dort, dass es auf jemanden wartet, der längst nichts mehr entscheidet.
    // Über die eigene Funktion, nicht über die Topf-Listen oben: nur sie meldet
    // die Änderung weiter (`SPACE_JOIN_WISH_EVENT`), sonst stünde die Anzeige bis
    // zum nächsten Öffnen weiter da.
    joinWish: (spaceId) => { removeSpaceJoinWish(spaceId); },
    // The "house without founder" notice of this house — over its own function so
    // the display hears about it (`SPACE_FOUNDER_GONE_EVENT`).
    founderGone: (spaceId) => { clearFounderGone(spaceId); },
    // 4350b: the house's waiting room tasks, bookings and absences in the
    // travelling pot (until 4350b the room tasks lay in a per-line key the plan
    // above cleared entry by entry).
    // 6575: and the file copies of this house still waiting for a member.
    houseOrders: (spaceId) => {
      dropHouseOrdersOfSpace(spaceId);
      // 6791g: the house's points, with what waits of them.
      void import("@/app/lib/house-points").then((m) => m.removeHousePointsLocal(spaceId))
        .catch((err) => console.warn("[space-purge] Punkte blieben liegen", err));
      void import("@/app/lib/cross-owner-delivery").then((m) => m.dropCopiesOfSpace(spaceId))
        .catch((err) => console.warn("[space-purge] Wartende Datei-Kopien blieben liegen", err));
    },
    // 4617: the copy of a house-chat history this device could no longer parse
    // (`aregoland_space_chats_unreadable`, card 6.24). It cannot be split by
    // channel, so it may hold this house's messages: leaving a house takes it
    // along — the history of every other house is the readable blob above.
    chatsUnreadable: () => { dropLocal("aregoland_space_chats_unreadable"); },
    // 6. Der MLS-Zustand liegt in der IndexedDB, nicht im localStorage — ohne ihn
    //    bliebe der Gruppen-Schlüssel des Hauses auf dem Gerät. Which records
    //    are the house's is the core's (`purgeMlsRecords`, 5202g).
    mlsRecords: async (spaceId) => {
      try {
        const records = (await listMlsGroupRecords()).map((rec) => ({ spaceId: rec?.spaceId, registrationId: rec?.registrationId }));
        for (const rec of houseRoles<{ spaceId: string; registrationId: number }[]>("purgeMlsRecords", { records: T(records), spaceId: T(spaceId) })) {
          await deleteMlsGroupRecord(rec.spaceId, rec.registrationId);
        }
      } catch { /* kein MLS-Speicher */ }
    },
    // 7012: the MLS epoch secrets, the keys of every file in the house cloud, and
    // the founder's grant for this device.
    epochSecrets: async (spaceId) => { try { await forgetEpochSecretsForSpaces([spaceId]); } catch { /* no store */ } },
    delegations: async (spaceId) => { try { await forgetDelegationsForSpaces([spaceId]); } catch { /* no store */ } },
    // 1197t: Der Ordner-Schlüssel-Zwischenspeicher — ROHES AES-256-Material für die
    // Ordner der Haus-Wolke. Von allen Töpfen der wichtigste: bleibt er liegen, sind
    // die Dateien nicht weg, sondern nur zugedeckt.
    folderKeys: async (spaceId) => { try { await forgetFolderKeysForSpace(spaceId); } catch { /* kein Speicher */ } },
    // 1197t: Die gebundene Ablage. Der Geheimtext wäre ohne Schlüssel zwar zu, aber
    // Dateiname, Typ und Größe stehen im Klartext daneben — und ein Name ist Inhalt.
    vault: async (spaceId) => { try { await dropVaultEntriesForSpace(spaceId); } catch { /* kein Speicher */ } },
  };
  // 5./6. What goes beside the plan, in the core's order (`PURGE_AFTER`).
  for (const step of steps.after) {
    const done = PURGE_AFTER[step](spaceId);
    if (done) await done;
  }
  // Media bytes and half-received files of the channels (started in step 2).
  await channelBytes;
  // (The re-creation guard was set in step 1b, before anything could fail.)
}

/**
 * 7012: what purges before 7012 left of houses this device cleared (the own
 * choices per house task, page reports, wishes, care times, epoch secrets …).
 * Runs once at start; which stores and which houses is the core's
 * (`leftoverPlan`): only a house on the re-creation guard that is not listed.
 */
export async function sweepClearedHouses(): Promise<void> {
  const cleared = readLocalList<string>(DELETED_SPACES_KEY);
  if (cleared.length === 0) return;
  const reads = houseRoles<{ keys: string[]; prefixes: string[] }>("leftoverReads", {});
  const raws = Object.fromEntries(reads.keys.map((key) => [key, readLocal(key)]));
  const listed = Object.fromEntries(reads.prefixes.map((prefix) => [prefix, listLocalKeys(prefix)]));
  const plan = houseRoles<Pick<PurgePlan, "actions"> & { spaceIds: string[] }>("leftoverPlan", {
    cleared: T(cleared), houses: T(loadSpaces().map((s) => s.id)), raws: T(raws), listed: T(listed),
  });
  applyPlan(plan);
  await Promise.allSettled([forgetEpochSecretsForSpaces(plan.spaceIds), forgetDelegationsForSpaces(plan.spaceIds)]);
}

/**
 * Nimmt den Wiederanlege-Schutz zurück. Nötig, wenn derselbe Mensch später
 * WIEDER in dasselbe Haus aufgenommen wird: ohne das bliebe das Haus für ihn für
 * immer unsichtbar, obwohl er drin ist.
 */
export function allowSpaceAgain(spaceId: string): void {
  if (!spaceId) return;
  houseRolesAct("allowSpaceAgain", { spaceId: T(spaceId) });
}
