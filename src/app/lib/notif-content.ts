/**
 * Benachrichtigungs-Inhalt-Schalter (446e, erweitert 448aq, Default 459) —
 * steuert, WAS in einer Benachrichtigung sichtbar wird: der Absender-/Anrufer-
 * Name und der Nachrichten-Inhalt.
 *
 * Default zeigt Name + Inhalt (459, Aras-Entscheidung): Anrufer-Name an,
 * Chat-Vorschau auf „full". Eine eingehende Meldung zeigt also out-of-the-box,
 * VON WEM sie ist und WAS drinsteht — denn „nur Neue Nachricht" wirkte für den
 * Nutzer wie eine kaputte Funktion. Wer es datensparsamer will, stellt es in der
 * UI herunter (Anruf-Name aus, Chat-Vorschau auf „sender"/„none"); das
 * HOCHstellen ist weiterhin mit Forensik-Hinweis bestätigt.
 *
 * Name/Inhalt löst die App REIN LOKAL auf (Kontakt/Profil, gleiche Quelle wie das
 * In-App-Banner) und zeigt sie — auch auf dem Sperrbildschirm, genau wie beim
 * Anrufer-Namen (440y). Über Google/Push läuft davon NIE etwas — die Push-Nutzlast
 * ist grundsätzlich inhaltsfrei; der gesperrte/beendete Fall füllt der kurz
 * geweckte WebView selbst nach (446d). Anders als beim Anruf (klingelt lange genug
 * zum Nachfüllen) kann der Nachrichten-Reveal auf dem gesperrten Gerät hinterher-
 * hinken, wenn der Absender im Weck-Moment nicht erreichbar ist (dokumentierte
 * Grenze des inhaltsfreien Push).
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
  /** Chat: wie viel in der Nachrichten-Benachrichtigung erscheint (Default `full`, 459). */
  chat_preview: ChatPreviewLevel;
}

export const NOTIF_CONTENT_KEY = "aregoland_notif_content";

/** 459: Standardmäßig Name + Inhalt — Anruf-Name an, Chat-Vorschau auf „full". */
export const NOTIF_CONTENT_DEFAULTS: NotifContentSettings = {
  caller_name: true,
  chat_preview: "full",
};

export function loadNotifContentSettings(): NotifContentSettings {
  if (typeof localStorage === "undefined") return { ...NOTIF_CONTENT_DEFAULTS };
  try {
    const raw = JSON.parse(localStorage.getItem(NOTIF_CONTENT_KEY) ?? "{}") as Record<string, unknown>;
    // 459: Default an — nur ein ausdrückliches `false` schaltet den Anrufer-Namen
    // aus. Wer die Einstellung je angefasst hat, hat den vollen Wert gespeichert
    // (saveNotifContentSettings schreibt das ganze Objekt), also bleibt seine
    // Wahl erhalten; nur unberührte Nutzer erben den neuen Standard.
    const caller_name = raw.caller_name !== false;
    let chat_preview: ChatPreviewLevel;
    if (raw.chat_preview === "full" || raw.chat_preview === "sender" || raw.chat_preview === "none") {
      chat_preview = raw.chat_preview;
    } else if (raw.chat_content === true) {
      // Migration der alten Zwei-Schalter-Variante (446e) auf die 3 Stufen.
      chat_preview = "full";
    } else if (raw.chat_sender === true) {
      chat_preview = "sender";
    } else {
      // 459: Unberührt → neuer Standard „Name + Inhalt".
      chat_preview = "full";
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
