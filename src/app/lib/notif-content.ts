/**
 * Benachrichtigungs-Inhalt-Schalter (446e) — steuert, WAS in einer
 * Benachrichtigung sichtbar wird: der Absender-/Anrufer-Name und der
 * Nachrichten-Inhalt.
 *
 * Default ALLE AUS (Datensparsamkeit zuerst): eine Benachrichtigung zeigt nur
 * „Neue Nachricht" / „Du hast eine neue Nachricht" bzw. „Eingehender Anruf" —
 * KEIN Name, KEIN Inhalt. Erst wenn der Nutzer einen Schalter bewusst
 * einschaltet (mit Forensik-Hinweis in der UI), löst die App Name bzw. Inhalt
 * REIN LOKAL auf (Kontakt/Profil, gleiche Quelle wie das In-App-Banner) und
 * zeigt ihn. Über Google/Push läuft davon NIE etwas — die Push-Nutzlast ist
 * grundsätzlich inhaltsfrei, weshalb der gesperrte/beendete Fall ohne lebenden
 * WebView ohnehin generisch bleibt (446d).
 *
 * War früher Idee 427; jetzt hier gebaut (427 bleibt geschlossen). Settings-UI
 * in `src/app/components/settings/NotificationsTab.tsx`.
 */

export type NotifContentKey = "caller_name" | "chat_sender" | "chat_content";

export interface NotifContentSettings {
  /** (1) Anruf: lokal aufgelösten Anrufer-Namen in der Anruf-Benachrichtigung zeigen. */
  caller_name: boolean;
  /** (2) Chat: lokal aufgelösten Absender-Namen in der Nachrichten-Benachrichtigung zeigen. */
  chat_sender: boolean;
  /** (3) Chat: Nachrichten-Inhalt (Vorschau) in der Benachrichtigung zeigen. */
  chat_content: boolean;
}

export const NOTIF_CONTENT_KEYS: NotifContentKey[] = ["caller_name", "chat_sender", "chat_content"];

export const NOTIF_CONTENT_KEY = "aregoland_notif_content";

/** Datensparsamkeit zuerst: alle Schalter Default AUS. */
export const NOTIF_CONTENT_DEFAULTS: NotifContentSettings = {
  caller_name: false,
  chat_sender: false,
  chat_content: false,
};

export function loadNotifContentSettings(): NotifContentSettings {
  if (typeof localStorage === "undefined") return { ...NOTIF_CONTENT_DEFAULTS };
  try {
    return { ...NOTIF_CONTENT_DEFAULTS, ...JSON.parse(localStorage.getItem(NOTIF_CONTENT_KEY) ?? "{}") };
  } catch {
    return { ...NOTIF_CONTENT_DEFAULTS };
  }
}

export function saveNotifContentSettings(settings: NotifContentSettings): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(NOTIF_CONTENT_KEY, JSON.stringify(settings));
}

/** (1) Anrufer-Namen in der Anruf-Benachrichtigung zeigen? */
export function showCallerName(): boolean {
  return loadNotifContentSettings().caller_name;
}

/** (2) Absender-Namen in der Nachrichten-Benachrichtigung zeigen? */
export function showChatSender(): boolean {
  return loadNotifContentSettings().chat_sender;
}

/** (3) Nachrichten-Inhalt in der Benachrichtigung zeigen? */
export function showChatContent(): boolean {
  return loadNotifContentSettings().chat_content;
}
