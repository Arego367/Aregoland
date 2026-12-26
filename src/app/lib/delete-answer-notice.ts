/**
 * 6878 (card 10.7) — the house answered a delete request of this person.
 *
 * A member may ask a house to delete a file whose copy lies in the own cloud;
 * an admin declines or deletes, with a reason if they like. The answer and the
 * reason stand under the own copy (`CloudScreen`, `ownDeleteRequest`); this
 * tells the person that it came: an in-app notice and, while the app is not in
 * front, the phone's own one; a tap opens the folder that holds the copy. The
 * phone's names neither file nor reason, it can be read on the lock screen. Whether a record IS such an answer is the core's
 * (`answersMine`): only the step from open to decided, so once per answer.
 *
 * Behind the same switches as every house notice. Without an own copy (deleted
 * meanwhile, or in the trash) there is nothing to say it about.
 */
import i18n from '@/i18n/i18n';
import { appIsInForeground, postAppNotification } from '@/app/lib/app-notification';
import { showAppToast } from '@/app/lib/app-toast';
import { readRecords, type CloudIndexFileRecord } from '@/app/lib/cloud-index-sync';
import { spaceEventAllowed } from '@/app/lib/menschen-rooms';
import { decideNotif } from '@/app/lib/notif-gate';
import { deliverNotificationTarget, targetForCloudFolder } from '@/app/lib/notification-tap';
import { answersOwnRequest, type SpaceIndexFileDeleteRequestRecord } from '@/app/lib/space-cloud-index-sync';
import { loadSpaces } from '@/app/lib/spaces-domain';

export function noticeDeleteAnswer(before: SpaceIndexFileDeleteRequestRecord, after: SpaceIndexFileDeleteRequestRecord): void {
  if (!answersOwnRequest(before, after)) return;
  const copy = readRecords<CloudIndexFileRecord>('file')
    .find((f) => f.sourceSpaceId === after.spaceId && f.sourceSpaceFileId === after.spaceFileId && !f.deletedAt);
  if (!copy) return;
  const d = decideNotif('spaces', { chatId: after.spaceId, muted: !spaceEventAllowed(after.spaceId, 'important') });
  if (!d.show) return;
  const house = loadSpaces().find((s) => s.id === after.spaceId)?.name || copy.sourceSpaceName || 'Aregoland';
  const target = targetForCloudFolder(copy.folderId);
  showAppToast({
    text: i18n.t(after.status === 'accepted' ? 'cloud.deleteAnswerAccepted' : 'cloud.deleteAnswerDeclined', { house, file: copy.name }),
    type: 'info',
    onClick: () => deliverNotificationTarget(target),
  });
  if (appIsInForeground()) return;
  postAppNotification(house, {
    body: i18n.t('cloud.deleteAnswerPhone'), icon: '/favicon.ico', tag: `aregoland-delete-answer-${after.id}`, silent: !d.sound,
  }, target);
}
