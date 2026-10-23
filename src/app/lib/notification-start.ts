/**
 * Wohin die App STARTET, wenn sie über eine angetippte Meldung hochkommt.
 *
 * Ohne das beginnt die App immer auf der Startseite und springt erst nach dem
 * ersten Malen weiter. Wer auf eine Nachrichten-Meldung tippt, sah darum bisher
 * Startseite → Menschen-Liste → (selbst antippen) → Chat. Aras dazu: „Das ist
 * verwirrend, denn keiner erwartet es, das es noch was gemacht wird bzw. es
 * sollte direkt den Chat öffnen."
 *
 * Zwei Dinge passieren hier:
 *  • Aus dem gepufferten Ziel wird der ERSTE Bildschirm gewählt — die Startseite
 *    blitzt gar nicht erst auf.
 *  • Ein grobes Nachrichten-Ziel („irgendeine Nachricht") wird REIN LOKAL
 *    geschärft: Steht genau ein Chat mit Ungelesenem, ist er gemeint.
 *
 * EISERNE REGEL: Alles hier ist lokale Auflösung aus dem eigenen Speicher. Der
 * Weckruf bleibt inhaltsfrei; weder Chat noch Absender reisen je über Push oder
 * Server (siehe notification-target.ts).
 */

import { loadPersistedChats } from "@/app/lib/chats";
import { resolveSenderDisplayName } from "@/app/lib/app-helpers";
import { peekPendingNotificationTarget, NOTIFICATION_TARGET_RESOLVED_EVENT, type NotificationTarget } from "@/app/lib/notification-target";

/**
 * So frisch muss die letzte Nachricht eines Chats sein, damit ein GROBES
 * Nachrichten-Ziel („irgendeine Nachricht") auf ihn zeigen darf. Deckt „Meldung
 * kam an, Nutzer tippt kurz darauf" großzügig ab und schließt alte, nie
 * geöffnete Chats aus. Liegt nichts Frisches vor, bleibt es bei der Liste — der
 * Chat geht dann von selbst auf, sobald die gemeldete Nachricht eintrifft
 * (`claimNotificationTapFor`).
 */
const MESSAGE_TARGET_FRESH_MS = 10 * 60_000;

/** Der Datensatz, den `App` braucht, um einen Chat zu öffnen. */
export interface TargetChat {
  id: string;
  name: string;
  avatarUrl: string;
  isGroup: boolean;
  roomId: string;
}

/** Die Bildschirme, auf denen die App starten kann. */
export type StartScreen =
  | "menschen"
  | "chatConversation"
  | "calendar"
  | "family"
  | "spaces"
  | "kreis"
  | "settings";

function toTargetChat(chat: ReturnType<typeof loadPersistedChats>[number]): TargetChat {
  return {
    id: chat.id,
    name: chat.isGroup ? chat.name : resolveSenderDisplayName(chat.id),
    avatarUrl: chat.avatarUrl ?? "",
    isGroup: chat.isGroup,
    roomId: chat.roomId,
  };
}

/**
 * Den Chat zu einem Ziel bestimmen — oder `null`, wenn keiner eindeutig ist.
 *
 * • Genaues Ziel (`chat`): der benannte Chat, falls er lokal existiert.
 * • Grobes Ziel (`messages`): nur dann ein Chat, wenn GENAU EINER Ungelesenes
 *   hat. Bei mehreren wäre jede Wahl geraten — dann gehört die Entscheidung
 *   dem Nutzer und er landet auf der Menschen-Liste, wo alle ihr Zeichen tragen.
 */
export function resolveTargetChat(target: NotificationTarget): TargetChat | null {
  const chats = loadPersistedChats();
  if (target.screen === "chat") {
    const hit = chats.find((c) => c.id === target.chatId);
    return hit ? toTargetChat(hit) : null;
  }
  if (target.screen === "messages") {
    // `unreadCount` ist ein ALT-Bestand: Ein Chat, den der Nutzer vor Tagen
    // liegen ließ, steht dort genauso auf „ungelesen" wie ein frischer. Ohne die
    // Frist öffnete ein Tap auf „Neue Nachricht" womöglich den alten Chat — und
    // räumte dabei dessen Ungelesen-Zeichen und Verpasst-Marker weg, obwohl ihn
    // niemand lesen wollte. `sortKey` ist der Zeitpunkt der letzten Nachricht
    // (updateChatLastMessage), taugt also als „das kann die gemeldete sein".
    const now = Date.now();
    const unread = chats.filter((c) => c.unreadCount > 0 && now - c.sortKey <= MESSAGE_TARGET_FRESH_MS);
    // 3495bs: why a coarse tap went where it went — counts only, no chat. The
    // probe writes it (and mirrors it into the shell's device log).
    try {
      window.dispatchEvent(new CustomEvent(NOTIFICATION_TARGET_RESOLVED_EVENT, {
        detail: { fresh: unread.length, to: unread.length === 1 ? "chat" : "list" },
      }));
    } catch { /* Diagnose ist Beiwerk */ }
    return unread.length === 1 ? toTargetChat(unread[0]) : null;
  }
  return null;
}

/**
 * Wohin ein GROBES Nachrichten-Ziel führt, wenn sich kein einzelner Chat
 * bestimmen lässt.
 *
 * Nicht fest „Menschen": Seit dem Umzug der Gruppen in den Kreis (11.4) blendet
 * `buildMenschenEntries` JEDEN `isGroup`-Chat aus. Kam die Meldung aus einem
 * Gruppen-Chat, landete der Tap damit auf einer Liste, in der dieser Chat gar
 * nicht vorkommt — der Nutzer sah nichts von dem, was ihm gemeldet worden war.
 *
 * Also entscheidet der eigene Speicher: Ist alles frisch Ungelesene eine Gruppe,
 * führt der Tap in den Kreis; sonst (auch bei gemischt oder gar nichts) bleibt
 * es bei den Menschen, wo 1:1-Chats UND Kontakt-Anfragen zusammenlaufen. Rein
 * lokal, wie die ganze Ziel-Auflösung.
 */
export function messageFallbackScreen(): StartScreen {
  const now = Date.now();
  const fresh = loadPersistedChats().filter(
    (c) => c.unreadCount > 0 && now - c.sortKey <= MESSAGE_TARGET_FRESH_MS,
  );
  return fresh.length > 0 && fresh.every((c) => c.isGroup) ? "kreis" : "menschen";
}

/** Der Bildschirm, auf dem ein Ziel gröbstenfalls landet. */
export function screenForTarget(target: NotificationTarget): StartScreen {
  switch (target.screen) {
    // Eine Nachricht kann aus einem 1:1-Chat ODER einer Kreis-Gruppe kommen —
    // wohin, sagt der eigene Speicher (siehe messageFallbackScreen).
    case "messages":
      return messageFallbackScreen();
    // Kontakt-Anfragen leben fest auf dem Menschen-Screen.
    case "contacts":
      return "menschen";
    case "chat":
      return "chatConversation";
    case "calendar":
      return "calendar";
    case "family":
      return "family";
    case "spaces":
      return "spaces";
    case "kreis":
      return "kreis";
    case "notifications":
      return "settings";
  }
}

/**
 * Der Start-Zustand für `App`, falls die App gerade über eine angetippte Meldung
 * hochkommt. `null` heißt „ganz normaler Start" — dann bleibt alles wie bisher.
 *
 * Wird beim AUFBAU des React-Zustands gelesen, also bevor irgendetwas gemalt
 * wurde. Das Ziel selbst bleibt im Puffer: Der reguläre Handler bekommt es
 * gleich darauf noch einmal und erledigt die Feinarbeit (Termin-Detail,
 * Haus-Kanal, Einstellungs-Untermenü).
 */
export function notificationStartState(): { screen: StartScreen; chat: TargetChat | null } | null {
  const target = peekPendingNotificationTarget();
  if (!target) return null;
  const chat = resolveTargetChat(target);
  // Ohne auflösbaren Chat wäre „chatConversation" ein leerer Bildschirm —
  // dann auf die Liste, wo der ungelesene Chat sein Zeichen trägt. Welche Liste
  // das ist, entscheidet screenForTarget: bei einer Gruppen-Nachricht der Kreis,
  // sonst die Menschen.
  if (!chat) {
    const screen = screenForTarget(target);
    return { screen: screen === "chatConversation" ? messageFallbackScreen() : screen, chat: null };
  }
  return { screen: "chatConversation", chat };
}
