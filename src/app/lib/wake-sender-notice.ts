/**
 * 6583: the shell's coarse wake notice names who woke us — before the content
 * is here.
 *
 * WHY. A notice said only „Neue Nachricht" / „Neue Datei" / „Neue Aufgabe",
 * although the person had names switched on (Aras, 6583a). The name was put
 * in only once the CONTENT was filed (`nativeEnrichWakeup` at the message,
 * `announceDayWake` at the day kinds). When nobody has a Nest and the sender's
 * app has ended (swiped away), the content stays on the sender's phone until
 * both apps are open at once (card 4.132 „The honest limit") — and the notice
 * stayed nameless for good (diag #425/#427/#428, 17.12.2026).
 *
 * WHAT. The woken page already knows who woke it: the wake-up's blinded pair
 * room (`rn`/`rt`) resolves only against this device's own contact rooms, and
 * the server derives that room from the sender's signed identity
 * (`delivery-wake.ts` `resolveWakeupRoom`). From it the page names the sender
 * at once, purely locally, under the SAME rules as the content path: the
 * effective preview level (FSK-gated), the chat's mute and the type switch
 * (`decideNotif`), a further identity says no name (3301). The words are the
 * existing ones: name as title and the kind's generic line as body (a
 * message, a file) or the day rule's words (`dayWakeNoticeText`, no title of
 * the thing — it is not here yet). When the content comes later, its own
 * enrichment replaces this one with the preview.
 *
 * NOT. Nothing leaves the device; the push still carries no name. A replayed
 * wake-up (the app is opening) and a visible app post nothing. A kind without
 * a notice of its own (`sync`, `deliver`, `revoke`, `seen`) is not touched.
 */

import i18n from "@/i18n/i18n";
import { loadIdentity } from "@/app/auth/identity";
import { loadPersistedChats } from "@/app/lib/chats";
import { getPeerIdFromRoomId, resolveKnownSenderName, resolvePeerLabel } from "@/app/lib/app-helpers";
import { ownIdentityForRoom } from "@/app/lib/identities/haus-identity";
import { isHiddenConversation } from "@/app/lib/identities/hidden-identities";
import { decideNotif } from "@/app/lib/notif-gate";
import { effectiveChatPreviewLevel } from "@/app/lib/notif-content";
import { encodeNotificationTarget, type NotificationTarget } from "@/app/lib/notification-target";
import { targetForChat } from "@/app/lib/notification-tap";
import { dayWakeNoticeText, type DayWakeWhat } from "@/app/lib/push-triggers";
import type { ChatPreviewLevel } from "@/app/lib/notif-content";
import { chatForWakeTags } from "@/app/lib/wake-target-chat";

type ChatRow = ReturnType<typeof loadPersistedChats>[number];

/** The wake kinds whose coarse notice this names. */
export type NamedWakeKind = "message" | "file" | "calendar" | "task" | "list";

const DAY_WHAT: Record<"calendar" | "task" | "list", DayWakeWhat> = { calendar: "calendar", task: "task", list: "list" };

export function isNamedWakeKind(kind: unknown): kind is NamedWakeKind {
  return kind === "message" || kind === "file" || kind === "calendar" || kind === "task" || kind === "list";
}

export interface WakeSenderNotice {
  kind: NamedWakeKind;
  title: string;
  body?: string;
  /** Where the tap goes — only when it is more exact than the shell's own. */
  target?: NotificationTarget;
}

/** Why nothing is named — content-free words for the diagnostics line. */
export type WakeSenderSkip = "kind" | "identity" | "hidden" | "unknown" | "switch" | "level";

/**
 * The notice for a wake-up of `kind` from `peerId`, or why there is none.
 * Pure over what it is handed — the scenario `connection.wake-names-sender`
 * drives it with a made-up contact.
 */
export function wakeSenderNoticeFor(input: {
  kind: string | undefined;
  peerId: string;
  /** The chat the wake-up names (its tags) or the 1:1 chat of its room; null = none on this device. */
  chat: ChatRow | null;
  /** `false` when the room is a further identity's (3301): no name. */
  named: boolean;
  level: ChatPreviewLevel;
  /** The switches (type, mute, quiet time) for this chat or sender. */
  show: boolean;
  /** The person's shared label, or null when this device knows no name (default: the app's). */
  labelOf?: (peerId: string) => string | null;
}): WakeSenderNotice | WakeSenderSkip {
  const { kind, peerId, chat, named, level, show } = input;
  const labelOf = input.labelOf ?? knownLabel;
  if (!isNamedWakeKind(kind)) return "kind";
  if (!named) return "identity";
  if (chat && isHiddenConversation(chat)) return "hidden";
  if (!show) return "switch";
  if (level === "none") return "level";
  if (kind === "message" || kind === "file") {
    const title = chat && (chat.isGroup || chat.identityId) ? chat.name : labelOf(peerId);
    if (!title) return "unknown";
    const body = kind === "file" ? i18n.t("settings.notifContentGenericFileBody") : i18n.t("settings.notifContentGenericBody");
    return { kind, title, body, ...(chat ? { target: targetForChat(chat.id) } : {}) };
  }
  const senderName = labelOf(peerId);
  if (!senderName) return "unknown";
  const notice = dayWakeNoticeText(DAY_WHAT[kind], {
    senderName,
    objectTitle: null,
    level,
    named: true,
  }, (key, vars) => i18n.t(key, vars));
  return { kind, title: notice.title, ...(notice.body ? { body: notice.body } : {}) };
}

/** Regel 230: the shared label — only when a name or AL-ID is known (never „Unbekannt"). */
function knownLabel(peerId: string): string | null {
  return resolveKnownSenderName(peerId) ? resolvePeerLabel(peerId) : null;
}

/** The 1:1 chat of a pair room (or with that peer), when this device has one. */
function pairChatOf(room: string, peerId: string): ChatRow | null {
  const rows = loadPersistedChats();
  return rows.find((r) => !r.isGroup && r.roomId === room)
    ?? rows.find((r) => !r.isGroup && (r.peerId === peerId || r.id === peerId))
    ?? null;
}

/**
 * Name the coarse notice of a live wake-up whose room is resolved. Returns
 * what it did, for the caller's diagnostics line; posts through `enrich`.
 */
export async function nameWakeNotice(
  routing: { kind?: string; cn?: string; ct?: string; replayed?: boolean },
  room: string,
  deps: { visible: () => boolean; enrich: (kind: string, title: string, body?: string, target?: string) => void },
): Promise<WakeSenderNotice | WakeSenderSkip | "replayed" | "visible"> {
  if (!isNamedWakeKind(routing.kind)) return "kind";
  if (routing.replayed) return "replayed";
  if (deps.visible()) return "visible";
  const page = loadIdentity();
  const own = ownIdentityForRoom(room);
  const peerId = getPeerIdFromRoomId(room, own?.deviceId ?? page?.deviceId);
  if (!peerId) return "unknown";
  const kind = routing.kind;
  let chat: ChatRow | null = null;
  if (kind === "message" || kind === "file") {
    const tags = (routing.ct ?? "").split(".").filter(Boolean);
    if (routing.cn && tags.length) chat = await chatForWakeTags(routing.cn, tags);
    chat ??= pairChatOf(room, peerId);
  }
  const category = kind === "message" ? "messages" : kind === "file" ? "files" : kind;
  const decision = decideNotif(category, chat ? { chatId: chat.id } : { senderDeviceId: peerId });
  const out = wakeSenderNoticeFor({
    kind,
    peerId,
    chat,
    named: !!own && own.deviceId === page?.deviceId,
    level: chat && isHiddenConversation(chat) ? "none" : effectiveChatPreviewLevel(),
    show: decision.show,
  });
  if (typeof out === "string") return out;
  deps.enrich(out.kind, out.title, out.body, out.target ? encodeNotificationTarget(out.target) : undefined);
  return out;
}
