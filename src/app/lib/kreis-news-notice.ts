/**
 * Telling the person what is new in the Kreis, and where (3454).
 *
 * The shell posts „Neues im Kreis" from a content-free wake-up; only this
 * device knows, once the content is filed, which group it was. So the
 * receiving side, right after it noted the news (`kreis-news.ts`):
 *
 * - redeems a tapped coarse „Neues im Kreis" (cold start: the tap came before
 *   the content) by opening that place;
 * - otherwise, with the app not visible, replaces the shell's line with the
 *   group's name and what is new, and points its tap at that group
 *   (`nativeEnrichWakeup`, the same way a chat message names its sender).
 *
 * Name and target are resolved here, locally — never from the push.
 */

import i18n from "@/i18n/i18n";
import { noteKreisNews, loadKreisNews, KREIS_NEWS_KIDS, KREIS_NEWS_AREA_LABEL, type KreisNewsArea } from "@/app/lib/kreis-news";
import { encodeNotificationTarget, type NotificationTarget } from "@/app/lib/notification-target";
import { claimCircleTap, deliverNotificationTarget, targetForKreis } from "@/app/lib/notification-tap";
import { appIsVisible } from "@/app/lib/app-notification";
import { nativeEnrichWakeup } from "@/app/lib/native/bridge";
import { effectiveChatPreviewLevel } from "@/app/lib/notif-content";
import { isHiddenConversation } from "@/app/lib/identities/hidden-identities";
import { loadPersistedChats } from "@/app/lib/chats";
import { loadGroupMeta } from "@/app/lib/menschen-group-members";
import { isChildAccount } from "@/app/lib/child-lock";
import { whenCards } from "@/app/lib/core/app-core";

function targetForPlace(key: string): NotificationTarget {
  return key === KREIS_NEWS_KIDS ? targetForKreis({ kids: true }) : targetForKreis({ groupId: key });
}

/** A hidden identity's group says nothing and leads nowhere (3301 H5b/H5c). */
function isHiddenPlace(key: string): boolean {
  if (key === KREIS_NEWS_KIDS) return false;
  const chat = loadPersistedChats().find((c) => c.id === key);
  return isHiddenConversation({ id: key, identityId: chat?.identityId });
}

function placeName(key: string): string | null {
  if (key === KREIS_NEWS_KIDS) return i18n.t(isChildAccount() ? "kreis.childrenTitleOwn" : "kreis.childrenTitle");
  const name = loadGroupMeta(key)?.name ?? loadPersistedChats().find((c) => c.id === key)?.name;
  return typeof name === "string" && name.trim() ? name : null;
}

export interface KreisNewsNotice {
  title: string;
  body?: string;
  target: NotificationTarget;
}

/**
 * The line for everything unseen in the Kreis right now. One place: its name,
 * what is new there, and the tap opens it. Several: „Neues im Kreis", the
 * names, and the tap opens the list. At the preview level „none" the words
 * stay generic — the target does not hang on the level (1336).
 */
export function kreisNewsNotice(): KreisNewsNotice | null {
  const news = loadKreisNews();
  const places = Object.keys(news)
    .filter((key) => !isHiddenPlace(key))
    .sort((a, b) => news[b].at - news[a].at);
  if (places.length === 0) return null;
  const generic = i18n.t("settings.notifTestKindCircle");
  const showNames = effectiveChatPreviewLevel() !== "none";
  if (places.length === 1) {
    const key = places[0];
    const name = showNames ? placeName(key) : null;
    return {
      title: name ?? generic,
      body: showNames
        ? i18n.t("kreis.newsSubtitle", { areas: news[key].areas.map((a) => i18n.t(KREIS_NEWS_AREA_LABEL[a])).join(", ") })
        : undefined,
      target: targetForPlace(key),
    };
  }
  const names = showNames ? places.map(placeName).filter((n): n is string => !!n) : [];
  return { title: generic, body: names.length ? names.join(", ") : undefined, target: { screen: "kreis" } };
}

/**
 * Note a member's content for `key` and tell the person. Call it only for a
 * stand that is really new on this device.
 *
 * 3642x: the record lives in the core's cards module (card 0.134.5), which
 * loads after the first paint — a receiver that runs before it waits for it
 * here (the content itself is filed already; only the „Neu" waits).
 */
export async function noteAndAnnounceKreisNews(key: string, area: KreisNewsArea): Promise<void> {
  await whenCards();
  if (!noteKreisNews(key, area)) return; // they are looking at it
  if (!isHiddenPlace(key) && claimCircleTap()) {
    deliverNotificationTarget(targetForPlace(key));
    return;
  }
  if (appIsVisible()) return;
  const notice = kreisNewsNotice();
  if (notice) nativeEnrichWakeup("moment", notice.title, notice.body, encodeNotificationTarget(notice.target));
}
