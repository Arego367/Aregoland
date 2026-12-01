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
import { NOTIFICATION_TARGET_RESOLVED_EVENT, type NotificationTarget } from "@/app/lib/notification-target";
import { peekPendingNotificationTarget } from "@/app/lib/notification-tap";
import { deliveryAsk } from "@/app/lib/core/delivery-core";

/**
 * (4454ay: die Regeln dieser Datei sind die des Kerns — card 0 part `delivery`,
 * `transport::delivery::tap`; hier werden nur die Chats gelesen und der
 * Datensatz für `App` gebaut.) So frisch (zehn Minuten) muss die letzte Nachricht eines Chats sein, damit ein GROBES
 * Nachrichten-Ziel („irgendeine Nachricht") auf ihn zeigen darf. Deckt „Meldung
 * kam an, Nutzer tippt kurz darauf" großzügig ab und schließt alte, nie
 * geöffnete Chats aus. Liegt nichts Frisches vor, bleibt es bei der Liste — der
 * Chat geht dann von selbst auf, sobald die gemeldete Nachricht eintrifft
 * (`claimNotificationTapFor`).
 */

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
  | "settings"
  /** 5561: a Nest notice — the Wolke, where the Nest's page opens. */
  | "cloud";

type Chat = ReturnType<typeof loadPersistedChats>[number];

/** The rows as the core reads them. */
function rowsOf(chats: Chat[]) {
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "number" ? String(v) : null);
  return chats.map((c) => ({ id: c.id, group: c.isGroup === true, unread: n(c.unreadCount), sortKey: n(c.sortKey) }));
}

type Part = { chat: number | null; resolved: { fresh: number; to: string } | null };

function ask<T>(part: string, chats: Chat[], target?: NotificationTarget): T {
  return deliveryAsk<T>({ q: "ntStart", part, chats: rowsOf(chats), now: Date.now(), ...(target ? { target: JSON.stringify(target) } : {}) });
}

/** 3495bs: why a coarse tap went where it went — counts only, no chat. */
function sayResolved(resolved: Part["resolved"]): void {
  if (!resolved) return;
  try {
    window.dispatchEvent(new CustomEvent(NOTIFICATION_TARGET_RESOLVED_EVENT, { detail: resolved }));
  } catch { /* Diagnose ist Beiwerk */ }
}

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
  const r = ask<Part>("chat", chats, target);
  // 3495bs: the probe writes it (and mirrors it into the shell's device log).
  sayResolved(r.resolved);
  return r.chat === null ? null : toTargetChat(chats[r.chat]);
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
  return ask<StartScreen>("fallback", loadPersistedChats());
}

/** Der Bildschirm, auf dem ein Ziel gröbstenfalls landet. */
export function screenForTarget(target: NotificationTarget): StartScreen {
  // Eine Nachricht kann aus einem 1:1-Chat ODER einer Kreis-Gruppe kommen —
  // wohin, sagt der eigene Speicher (siehe messageFallbackScreen); Kontakt-
  // Anfragen leben fest auf dem Menschen-Screen.
  return ask<StartScreen | null>("screen", loadPersistedChats(), target) ?? (undefined as never);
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
  const chats = loadPersistedChats();
  // Ohne auflösbaren Chat wäre „chatConversation" ein leerer Bildschirm —
  // dann auf die Liste, wo der ungelesene Chat sein Zeichen trägt (bei einer
  // Gruppen-Nachricht der Kreis, sonst die Menschen; der Kern wählt).
  const r = ask<Part & { screen: StartScreen | null }>("state", chats, target);
  sayResolved(r.resolved);
  return { screen: r.screen ?? (undefined as never), chat: r.chat === null ? null : toTargetChat(chats[r.chat]) };
}
