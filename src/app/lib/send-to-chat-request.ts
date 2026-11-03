/**
 * Aregoland — asking for „An wen senden?" from anywhere (cover sheet 4317).
 *
 * A Wolke file's menu and a phone-gallery tile live deep in their screens; the
 * dialog and the way into the chosen chat belong to the App
 * (SendToChatHost). This is the doorbell between them: the screen says what
 * goes (a subtitle and how to read the files), the host does the rest.
 */

export const SEND_TO_CHAT_EVENT = 'aregoland-send-to-chat';

export interface SendToChatRequest {
  /** Under the title: the file name, or „N Fotos". */
  subtitle: string;
  /** Read the files only once a chat is chosen. */
  load: () => Promise<File[]>;
}

export function requestSendToChat(req: SendToChatRequest): void {
  try {
    window.dispatchEvent(new CustomEvent<SendToChatRequest>(SEND_TO_CHAT_EVENT, { detail: req }));
  } catch { /* no window (test) */ }
}
