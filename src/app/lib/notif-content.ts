/**
 * Benachrichtigungs-Inhalt-Schalter (446e, erweitert 448aq) — steuert, WAS in
 * einer Benachrichtigung sichtbar wird: der Absender-/Anrufer-Name und der
 * Nachrichten-Inhalt.
 *
 * Default ALLES generisch (Datensparsamkeit zuerst): eine Benachrichtigung zeigt
 * nur „Neue Nachricht" / „Du hast eine neue Nachricht" bzw. „Eingehender Anruf" —
 * KEIN Name, KEIN Inhalt. Erst wenn der Nutzer es bewusst hochstellt (mit
 * Forensik-Hinweis in der UI), löst die App Name bzw. Inhalt REIN LOKAL auf
 * (Kontakt/Profil, gleiche Quelle wie das In-App-Banner) und zeigt ihn — auch
 * auf dem Sperrbildschirm, genau wie beim Anrufer-Namen (440y). Über Google/Push
 * läuft davon NIE etwas — die Push-Nutzlast ist grundsätzlich inhaltsfrei; der
 * gesperrte/beendete Fall füllt der kurz geweckte WebView selbst nach (446d).
 *
 * Anruf-Name bleibt EIN Schalter (an/aus). Die Chat-Vorschau ist seit 448aq eine
 * 3-Stufen-Auswahl (wie Signal): nichts / nur Name / Name + Inhalt.
 *
 * War früher Idee 427; jetzt hier gebaut (427 bleibt geschlossen). Settings-UI
 * in `src/app/components/settings/NotificationsTab.tsx`.
 */

/** 448aq: Stufen der Chat-Vorschau in der Nachrichten-Benachrichtigung. */
export type ChatPreviewLevel = "none" | "sender" | "full";

/** Reihenfolge von „verrät am wenigsten" zu „verrät am meisten" (für Hoch-/Runter-Vergleiche). */
export const CHAT_PREVIEW_ORDER: ChatPreviewLevel[] = ["none", "sender", "full"];

export interface NotifContentSettings {
  /** Anruf: lokal aufgelösten Anrufer-Namen in der Anruf-Benachrichtigung zeigen. */
  caller_name: boolean;
  /** Chat: wie viel in der Nachrichten-Benachrichtigung erscheint (Default `none`). */
  chat_preview: ChatPreviewLevel;
}

export const NOTIF_CONTENT_KEY = "aregoland_notif_content";

/** Datensparsamkeit zuerst: Anruf-Name aus, Chat-Vorschau auf „nichts". */
export const NOTIF_CONTENT_DEFAULTS: NotifContentSettings = {
  caller_name: false,
  chat_preview: "none",
};

export function loadNotifContentSettings(): NotifContentSettings {
  if (typeof localStorage === "undefined") return { ...NOTIF_CONTENT_DEFAULTS };
  try {
    const raw = JSON.parse(localStorage.getItem(NOTIF_CONTENT_KEY) ?? "{}") as Record<string, unknown>;
    const caller_name = raw.caller_name === true;
    let chat_preview: ChatPreviewLevel;
    if (raw.chat_preview === "full" || raw.chat_preview === "sender" || raw.chat_preview === "none") {
      chat_preview = raw.chat_preview;
    } else if (raw.chat_content === true) {
      // Migration der alten Zwei-Schalter-Variante (446e) auf die 3 Stufen.
      chat_preview = "full";
    } else if (raw.chat_sender === true) {
      chat_preview = "sender";
    } else {
      chat_preview = "none";
    }
    return { caller_name, chat_preview };
  } catch {
    return { ...NOTIF_CONTENT_DEFAULTS };
  }
}

export function saveNotifContentSettings(settings: NotifContentSettings): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(NOTIF_CONTENT_KEY, JSON.stringify(settings));
}

/** Anrufer-Namen in der Anruf-Benachrichtigung zeigen? */
export function showCallerName(): boolean {
  return loadNotifContentSettings().caller_name;
}

/** Gewählte Chat-Vorschau-Stufe. */
export function chatPreviewLevel(): ChatPreviewLevel {
  return loadNotifContentSettings().chat_preview;
}

/** Absender-Namen in der Nachrichten-Benachrichtigung zeigen? (Stufe ≥ „nur Name") */
export function showChatSender(): boolean {
  return loadNotifContentSettings().chat_preview !== "none";
}

/** Nachrichten-Inhalt (Vorschau) in der Benachrichtigung zeigen? (Stufe „Name + Inhalt") */
export function showChatContent(): boolean {
  return loadNotifContentSettings().chat_preview === "full";
}
