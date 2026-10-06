/**
 * Aregoland — the in-app notice on an answer to a wish (2702, sheet
 * `Wuensche-App-2702.html` §6; card 6.135).
 *
 * Who wrote the item or voted on it hears of a NEW status. The answering
 * device wakes them (`setWishVerdicts`, content-free push); this device, once
 * the signed answer is stored, posts the notice — the same gates as every
 * house notice (the house's own mode `spaceEventAllowed`, the category
 * „Haus & Räume“ via `decideNotif`), a tap opens the wish.
 */
import i18n from "@/i18n/i18n";
import { decideNotif } from "@/app/lib/notif-gate";
import { postAppNotification } from "@/app/lib/app-notification";
import { targetForWish } from "@/app/lib/notification-target";
import { spaceEventAllowed } from "@/app/lib/menschen-rooms";
import { hasFskFor } from "@/app/lib/fsk-catalog";
import type { Space } from "@/app/lib/spaces-domain";
import type { WishStatus } from "@/app/lib/space-wishes";

export function notifyWishAnswer(space: Space, args: { wishId: string; itemText: string; status: WishStatus }): void {
  if (!hasFskFor("space-feature:wishes") || space.features?.wishes !== true) return;
  if (!spaceEventAllowed(space.id, "important")) return;
  const d = decideNotif("spaces", { chatId: space.id });
  if (!d.show) return;
  const text = args.itemText.length > 80 ? `${args.itemText.slice(0, 79)}…` : args.itemText;
  postAppNotification(space.name, {
    body: `${i18n.t("spaces.wishes.answerNoticeTitle")} — ${i18n.t("spaces.wishes.answerNoticeBody", { status: i18n.t(`spaces.wishes.status_${args.status}`), text })}`,
    icon: "/favicon.ico",
    tag: `aregoland-wish-${args.wishId}`,
    silent: !d.sound,
  }, targetForWish(space.id, args.wishId));
}
