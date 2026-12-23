/**
 * What a message is called where only a line of it stands — its chat's row, a
 * toast, a notification, the question before deleting (6785af). A picture and
 * a voice message are named in the app's language: their stored text is a file
 * name or a fixed word, never something to show. The native app has the same
 * rule (`mediaPreview` in LineInbox.kt).
 */
import i18n from "@/i18n/i18n";

/** The text a voice message carries on the wire and in the history (the core's `filed`, older apps); only shown through here. */
export const VOICE_STORED_TEXT = "Sprachnachricht";

export interface PreviewedMessage {
  type?: string;
  text: string;
  fileName?: string;
  relatedTaskTitle?: string;
}

/** The line for a message; `max` shortens what a person wrote, never a name or a word of ours. */
export function messagePreview(msg: PreviewedMessage, max = Infinity): string {
  const cut = (text: string, at: number) => (text.length > at ? `${text.slice(0, at)}...` : text);
  if (msg.type === "image") return i18n.t("chat.messageText.image");
  if (msg.type === "audio") return i18n.t("chat.messageText.voice");
  if (msg.type === "file") return msg.fileName ?? i18n.t("chat.file.fallbackName");
  if (msg.type === "call") return i18n.t("chat.messageText.call");
  if (msg.type === "task_discussion_marker" && msg.relatedTaskTitle) return `📋 ${msg.relatedTaskTitle}: ${cut(msg.text, max - 20)}`;
  return cut(msg.text, max);
}

/** A quoted message's words: a voice message is quoted by its stored text. */
export const quotedText = (text: string): string => (text === VOICE_STORED_TEXT ? i18n.t("chat.messageText.voice") : text);
