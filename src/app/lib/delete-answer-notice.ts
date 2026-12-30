/**
 * 6878 (card 10.7) — the house answered a delete request of this person.
 *
 * A member may ask a house to delete a file whose copy lies in the own cloud;
 * an admin declines or deletes, with a reason if they like. The answer and the
 * reason stand under the own copy (`CloudScreen`, `ownDeleteRequest`); this
 * tells the person that it came: an in-app notice and, while the app is not in
 * front, the phone's own one; a tap opens the folder that holds the copy. The
 * phone's names neither file nor reason, it can be read on the lock screen.
 * Whether a record IS such an answer is the core's (`answersMine`): only the
 * step from open to decided, so once per answer. A file the house deleted for
 * good without answering says the same (6878r, `settlesMine`).
 *
 * Behind the same switches as every house notice. Without an own copy (deleted
 * meanwhile, or in the trash) there is nothing to say it about.
 */
import i18n from '@/i18n/i18n';
import { appIsInForeground, postAppNotification } from '@/app/lib/app-notification';
import { showAppToast } from '@/app/lib/app-toast';
import { copiesOf } from '@/app/lib/house-file-gone';
import { spaceEventAllowed } from '@/app/lib/menschen-rooms';
import { decideNotif } from '@/app/lib/notif-gate';
import { deliverNotificationTarget, targetForCloudFolder } from '@/app/lib/notification-tap';
import { loadSpaces } from '@/app/lib/spaces-domain';

export function noticeDeleteAnswer(spaceId: string, spaceFileId: string, deleted: boolean, requestId: string): void {
  const copy = copiesOf(spaceId, spaceFileId).find((f) => !f.deletedAt);
  if (!copy) return;
  const d = decideNotif('spaces', { chatId: spaceId, muted: !spaceEventAllowed(spaceId, 'important') });
  if (!d.show) return;
  const house = loadSpaces().find((s) => s.id === spaceId)?.name || copy.sourceSpaceName || 'Aregoland';
  const target = targetForCloudFolder(copy.folderId);
  showAppToast({
    text: i18n.t(deleted ? 'cloud.deleteAnswerAccepted' : 'cloud.deleteAnswerDeclined', { house, file: copy.name }),
    type: 'info',
    onClick: () => deliverNotificationTarget(target),
  });
  if (appIsInForeground()) return;
  postAppNotification(house, {
    body: i18n.t('cloud.deleteAnswerPhone'), icon: '/favicon.ico', tag: `aregoland-delete-answer-${requestId}`, silent: !d.sound,
  }, target);
}
