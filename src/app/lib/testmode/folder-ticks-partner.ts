/**
 * 7106 (cards 6 6.74, 10 10.7) — the founder's half of
 * `house.folder-ticks-pair`: runs inside the partner half (partner-half.ts) on
 * the Testhaus' founder device. The member that asks is another account.
 *
 *   `[Testlauf] house.folder-ticks-pair <nonce>` from a member → once its own
 *   round is free this side
 *    1. gives the member an ordinary role (a Testhaus member is a guest, and
 *       a guest only reads; 7106e), adds the room and the house folder „Prüf-Ordner <nonce>" with one file
 *       entry (no bytes) and gives the member there only „löschen"; `made`;
 *    2. says `trashed` once the file lies in the trash HERE, `restored` once
 *       it is back;
 *    3. gives the member only „hochladen" instead; `upload`; says `changed`
 *       once the delete date, the tag and the new folder, renamed and moved,
 *       stand here;
 *    4. makes the member a guest again and gives it every tick; `guest`; on the
 *       member's `tried` (it marked the file as an altered app would) watches
 *       that the file stays here; `refused`;
 *    5. on the member's `end` (or when it went silent) gives back the old role,
 *       removes the room, the ticks and every entry; the receipt `<nonce>`, or
 *       `[Testlauf-Spur] <nonce> <why>`.
 */
import { getSigningKey } from '@/app/auth/identity';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { createSpaceFolder } from '@/app/lib/space-cloud-api';
import {
  readSpaceRecord, readSpaceRecords, removeAndBroadcastSpaceRecord, saveAndBroadcastSpaceRecord, spaceFolderSubtree,
  type SpaceIndexFileRecord, type SpaceIndexFileTagRecord, type SpaceIndexFolderRecord,
} from '@/app/lib/space-cloud-index-sync';
import { createSpaceItemId } from '@/app/lib/space-id';
import { noteListDeleted } from '@/app/lib/space-list-deleted';
import { removeMemberRoomRights, setMemberRoomRights } from '@/app/lib/space-room-rights-sync';
import { sendSpaceSyncTo } from '@/app/lib/space-sync-send';
import { loadSpaces, memberHasDevice, memberRoleList, type Room } from '@/app/lib/spaces-domain';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { assignRoles, showHouse } from '@/app/lib/testmode/chat-away-partner';
import { holdForHouseCall, isRoundBusy } from '@/app/lib/testmode/partner-half';
import { receiptText, sendText } from '@/app/lib/testmode/peer';
import { ownTesthaus, pause, waitHeard, writeHouse } from '@/app/lib/testmode/post-block-partner';
import { trailText } from '@/app/lib/testmode/test-text';

export const FOLDER_TICKS_SCENARIO = 'house.folder-ticks-pair';
/** How long the founder waits for its own round to end before it takes the order. */
export const FOLDER_TICKS_FREE_WAIT_MS = 4 * 60_000;
/** How long either side waits for the other's next word or change. */
export const FOLDER_TICKS_STEP_WAIT_MS = 2 * 60_000;

/** The member's role for the run: no right of its own, but more than a guest. */
export const FOLDER_TICKS_ROLE = 'Prüf-Rolle';
/** How long a guest's deletion may take to arrive before it counts as refused. */
const REFUSED_AFTER_MS = 20_000;

/** Trail nonces: one per thing said, so the final answer stays apart. */
export const folderTicksNonce = {
  made: (n: string) => `${n}k`,
  trashed: (n: string) => `${n}d`,
  restored: (n: string) => `${n}r`,
  upload: (n: string) => `${n}u`,
  changed: (n: string) => `${n}c`,
  guest: (n: string) => `${n}g`,
  tried: (n: string) => `${n}t`,
  refused: (n: string) => `${n}x`,
  end: (n: string) => `${n}e`,
};

/** What both sides call the probe's entries, and the values the member sets. */
export const folderTicksNames = (nonce: string) => ({
  folder: `Prüf-Ordner ${nonce}`, file: `Prüf-Datei ${nonce}.txt`, tag: `pruef-${nonce}`, date: '2031-01-15',
  inner: `Prüf-Ziel ${nonce}`, made: `Prüf-Neu ${nonce}`, renamed: `Prüf-Umbenannt ${nonce}`,
});

/** `house.folder-ticks-pair` from `peer`: the founder's side, as described above. */
export async function folderTicksFounder(peer: string, nonce: string): Promise<void> {
  const say = (n: string, why: string) => sendText(peer, trailText(n, why));
  const { identity, calls } = getTestBridge();
  const sp = ownTesthaus(identity.deviceId);
  if (!sp) return say(nonce, 'dieses Gerät gründet kein Testhaus');
  const row = sp.members.find((m) => memberHasDevice(m, peer));
  if (!row) return say(nonce, 'der Fragende ist kein Mitglied im Testhaus dieses Gründers');
  const me = (hausIdentity(sp.id) ?? identity).deviceId;

  const giveUp = Date.now() + FOLDER_TICKS_FREE_WAIT_MS;
  while (isRoundBusy() || calls.inCall()) {
    if (Date.now() > giveUp) return say(nonce, `das Gerät des Gründers wurde nicht frei (${calls.inCall() ? 'ein Anruf läuft' : 'ein eigenes Szenario läuft'})`);
    await pause(2_000);
  }
  holdForHouseCall(Date.now() + 8 * FOLDER_TICKS_STEP_WAIT_MS);

  const names = folderTicksNames(nonce);
  const roomId = createSpaceItemId('sub');
  const fileId = `scfile-${crypto.randomUUID()}`;
  let folderId = '';
  // A role left by a run that died is not taken as the old one.
  const rolesBefore = memberRoleList(row).map(String).filter((r) => r !== FOLDER_TICKS_ROLE);
  let roled = false;
  const role = async (roles: readonly string[]) => {
    const after = await assignRoles(sp.id, me, row.deviceId, roles);
    if (!after) throw new Error(`die Rolle „${roles.join(', ')}" ließ sich dem Mitglied nicht geben (kein Rollen-Nachweis)`);
    roled = true;
    showHouse(after, me, [peer]);
  };
  const errors: string[] = [];
  const sendHouse = async () => {
    const now = loadSpaces().find((s) => s.id === sp.id);
    if (now) await sendSpaceSyncTo(peer, now);
  };
  const ticks = async (canUpload: boolean, canDelete: boolean) => {
    if (!(await setMemberRoomRights(sp.id, roomId, row.deviceId, { canSee: true, canUpload, canDelete }))) throw new Error('die Häkchen ließen sich nicht unterschreiben');
  };
  const seen = async (look: () => boolean, why: string) => {
    for (const end = Date.now() + FOLDER_TICKS_STEP_WAIT_MS; !look(); await pause(500)) if (Date.now() > end) throw new Error(why);
  };
  const file = () => readSpaceRecord<SpaceIndexFileRecord>('file', fileId);
  const below = () => readSpaceRecords<SpaceIndexFolderRecord>('folder', sp.id);
  try {
    await role([FOLDER_TICKS_ROLE]);
    folderId = (await createSpaceFolder(getSigningKey(identity), me, sp.id, names.folder, null)).id;
    const at = new Date().toISOString();
    saveAndBroadcastSpaceRecord('file', {
      id: fileId, spaceId: sp.id, updatedAt: at, folderId, name: names.file, mimeType: 'text/plain', sizeBytes: 8, storageProvider: 'custom-s3',
      storageKey: `testlauf/${fileId}`, createdByDeviceId: me, createdAt: at, mlsEpoch: null, folderKeyId: null, deletableAfter: null, recipientDeviceId: null,
      recipientUserFileId: null, recipientReceivedAt: null, deletedAt: null, retentionMode: null, retentionValue: null,
    } satisfies SpaceIndexFileRecord, 'add');
    const room: Room = { id: roomId, spaceId: sp.id, name: names.folder, creatorId: me, memberIds: [me, row.deviceId], channels: [], createdAt: at, cloudFolderId: folderId, cloudFolderSetAt: at };
    if (!(await writeHouse(sp.id, me, (fresh) => ({ ...fresh, rooms: [...(fresh.rooms ?? []), room] })))) throw new Error('der Prüf-Raum ließ sich im Testhaus nicht anlegen');
    await sendHouse();
    await ticks(false, true);
    await say(folderTicksNonce.made(nonce), 'angelegt');

    await seen(() => !!file()?.deletedAt, 'mit dem Häkchen „löschen" kam „in den Papierkorb" beim Gründer nicht an');
    await say(folderTicksNonce.trashed(nonce), 'im Papierkorb');
    await seen(() => !!file() && !file()?.deletedAt, 'mit dem Häkchen „löschen" kam das Zurückholen beim Gründer nicht an');
    await ticks(true, false);
    await say(folderTicksNonce.restored(nonce), 'zurück');

    const missing = () => [
      ...(file()?.deletableAfter?.startsWith(names.date) ? [] : ['das Löschdatum']),
      ...(readSpaceRecords<SpaceIndexFileTagRecord>('fileTag', sp.id).some((r) => r.fileId === fileId && r.tag === names.tag) ? [] : ['das Schlagwort']),
      ...(below().some((f) => f.name === names.renamed && f.parentFolderId === below().find((i) => i.name === names.inner)?.id) ? [] : ['der umbenannte und verschobene Ordner']),
    ];
    await seen(() => missing().length === 0, 'Änderungen mit dem Häkchen „hochladen" fehlen beim Gründer').catch((e: Error) => { throw new Error(`${e.message}: ${missing().join(', ')}`); });
    await say(folderTicksNonce.changed(nonce), 'geändert');

    await role(['guest']);
    await ticks(true, true);
    await say(folderTicksNonce.guest(nonce), 'gast');
    if (await waitHeard(peer, folderTicksNonce.tried(nonce), FOLDER_TICKS_STEP_WAIT_MS) === null) throw new Error('das Mitglied sagte nicht, dass es als Gast gelöscht hat');
    for (const end = Date.now() + REFUSED_AFTER_MS; Date.now() < end; await pause(500)) {
      if (!file() || file()?.deletedAt) throw new Error('der Gründer nahm das Löschen eines Gastes an');
    }
    await say(folderTicksNonce.refused(nonce), 'abgewiesen');
    if (await waitHeard(peer, folderTicksNonce.end(nonce), FOLDER_TICKS_STEP_WAIT_MS) === null) errors.push('das Mitglied sagte kein Ende');
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  } finally {
    // The standing house keeps nothing of the run, whatever happened above.
    try {
      for (const r of readSpaceRecords<SpaceIndexFileTagRecord>('fileTag', sp.id).filter((x) => x.fileId === fileId)) await removeAndBroadcastSpaceRecord('fileTag', sp.id, r.id);
      if (file()) await removeAndBroadcastSpaceRecord('file', sp.id, fileId);
      if (folderId) for (const id of spaceFolderSubtree(sp.id, folderId).reverse()) await removeAndBroadcastSpaceRecord('folder', sp.id, id);
      await removeMemberRoomRights(sp.id, roomId, row.deviceId);
      if (roled) await role(rolesBefore.length ? rolesBefore : ['guest']);
      if ((ownTesthaus(identity.deviceId)?.rooms ?? []).some((r) => r.id === roomId)) {
        await writeHouse(sp.id, me, (fresh) => ({ ...fresh, rooms: (fresh.rooms ?? []).filter((r) => r.id !== roomId), listDeletedIds: noteListDeleted(fresh.listDeletedIds, [roomId]) }));
        await sendHouse();
      }
    } catch (err) { errors.push(`der Prüf-Raum ließ sich nicht wieder wegräumen (${err instanceof Error ? err.message : String(err)})`); }
    holdForHouseCall(null);
  }
  await (errors.length ? say(nonce, errors.join('; ')) : sendText(peer, receiptText(nonce)));
}
