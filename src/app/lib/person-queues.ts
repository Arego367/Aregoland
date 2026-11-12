/**
 * What still waits for a person outside the delivery pot — and the one place
 * that lets go of it when that person is removed (Deckblatt 1875).
 *
 * THE RULE. Whoever removes a person sends them nothing more. The travelling
 * queues (`delivery-queue.ts`) already follow it through `forgetTarget`; the
 * queues here never moved into the pot, each has its own store on this device,
 * and until now nothing reached them. The phone kept delivering to someone the
 * human had removed — the removal was not true (**P16**), and data about an
 * ended connection stayed behind (**R6**).
 *
 * WHICH QUEUES BELONG HERE: the ones that serve the CONTACT, keyed by the pair
 * room with that device. The measure is the relation a queue serves, not the
 * device it goes to:
 *  - **In:** the file queue (direct files only) and the contact outbox
 *    (pairing, request, recommendation). Since 4352b the direct files lie in
 *    the pot as well (family `file`): `forgetTarget` takes them, and they are
 *    cleared here too. Since 4349 the text corrections, the
 *    deleted messages and a pending „delete for both" — since 4349b the history
 *    restore ask and yes (the ask's proof key stays on the device), since 4349c
 *    the calendar re-sync grant — lie in the pot (family `chat`, `chat-signals.ts`);
 *    `forgetTarget` takes them, and they are cleared here too, so removing a
 *    person sends nothing more either way.
 *  - **Out — circle queues** (areas, pinboard, moments, attachments, circle
 *    events, circle files): removing a contact does not end a shared circle.
 *    The circle keeps sending to its members, so a queue emptied here would
 *    only tear a hole into what the circle already accepted. They end with the
 *    membership, not with the contact.
 *  - **Out — family and Haus queues:** they serve the guardian link and the
 *    house membership, which a contact removal does not touch either.
 *  - **Out — profile and device-list share:** nothing is stored for them; the
 *    flush asks at send time whether the person is still a contact.
 *
 * ON EVERY DEVICE, FOR EVERY DEVICE OF THE PERSON. It runs from
 * `internalRemoveContact`, which both the local removal and the arriving
 * deletion note go through — so a sister device lets go of its own queues too.
 * It reaches that function by being handed in (`wirePersonQueues`, App.tsx),
 * not by being imported there; the reason stands at `wirePersonQueues`.
 * And it runs before that function's early return: the other devices of a
 * person are removed by id but were never contact rows of their own, and what
 * waits for them would otherwise stay.
 *
 * NOTHING NEW COMES INTO BEING. Every clear only writes when there was
 * something to take away — removing a person with nothing pending leaves no
 * trace, and a queue that never existed does not start existing here.
 */
import { loadIdentity } from "@/app/auth/identity";
import { deriveRoomId } from "@/app/auth/share";
import { clearDirectPendingFiles } from "@/app/lib/chats";
import { clearDeletePending, clearEditPending, clearPendingChatClear } from "@/app/lib/chat-signals";
import { clearRestoreAsk, clearRestoreGrant } from "@/app/lib/history-restore";
import { clearCalendarResync } from "@/app/lib/calendar-resync";
import { getContactOutboxForTarget, removeContactOutbox } from "@/app/lib/contact-outbox";

/**
 * Let go of everything on this device that still waits for `target`.
 *
 * The file queue is cleared through its async call (since 4352b orders in the
 * pot); the returned promise settles once it is. Every other queue is gone
 * when this returns.
 */
export function forgetPersonQueues(target: string): Promise<void> {
  if (!target) return Promise.resolve();
  for (const item of getContactOutboxForTarget(target)) removeContactOutbox(item.kind, item.targetDeviceId);
  const me = loadIdentity()?.deviceId;
  if (!me || me === target) return Promise.resolve();
  const room = deriveRoomId(me, target);
  clearEditPending(room);
  clearDeletePending(room);
  clearRestoreAsk(room);
  clearRestoreGrant(room);
  clearCalendarResync(room);
  clearPendingChatClear(room);
  return clearDirectPendingFiles(room).catch(() => {
    // IndexedDB unavailable — then nothing can be delivered from it either.
  });
}
