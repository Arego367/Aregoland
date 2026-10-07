/**
 * Zentraler Benachrichtigungs-Torwächter (873f — Fundament der Benachrichtigungs-
 * Reparatur 873).
 *
 * EINE Stelle entscheidet, ob eine LIVE (bei offener App) empfangene Sache eine
 * In-App-Meldung zeigt — und mit welchem Ton/Vibration. Alle Empfangs-Handler
 * (Chat, Datei, Termin, Aufgabe, Liste, Moment, Haus, Familie …) gehen hierüber,
 * damit „Schalter da, wirkt aber nicht" (Befund 873 G1) nicht wieder entsteht:
 * bisher prüfte z.B. der 1:1-Toast NUR die Chat-Stummschaltung und ignorierte
 * Master + Kategorie-Schalter.
 *
 * Reihenfolge (stärkste Sperre gewinnt):
 *  1. Master `push` aus → nichts (ausser `calls`: ein Anruf ist keine Meldung, 905x/2943).
 *  2. Kategorie-Schalter aus → nichts.
 *  3. Ruhe-Modus des Absenders/Chats (`getEffectiveDndForSender`: Stumm pro Chat
 *     + Ruhezeit eigen/Verwalter + Kalender-Block-DND), bzw. ein von außen
 *     gereichtes `muted` (z.B. pro-Haus/Raum stumm): 'silent' → nichts;
 *     'vibration' → zeigen, nur Vibration; sonst voll.
 *
 * Rein lokal, kein Server. Der Weck-Ruf-Pfad (offline, `sendWakeup`) hat seinen
 * eigenen Zwilling im Service Worker (`notifTypeOn`) und in der nativen Hülle
 * (`NotifPrefsStore.typeEnabled`); dieser Helfer ist der Vordergrund-Pfad.
 */

import { loadNotifSettings } from "@/app/lib/notif-settings";
import { getEffectiveDndForSender } from "@/app/lib/block-dnd";

/**
 * Kategorien mit eigenem, einzeln abschaltbarem Schalter (Untermenge der
 * `NotifSettings`-Schlüssel — ohne Master `push`, `sounds`, `reminderTitle`).
 */
export type NotifCategory =
  | "messages"
  | "calls"
  | "contact"
  | "calendar"
  | "task"
  | "list"
  | "files"
  | "moments"
  | "family"
  | "spaces"
  | "reminders";

export interface NotifDecision {
  /** Master + Kategorie an? (Der Anruf-Banner zeigt sich schon hieran — auch im
   *  Ruhe-Modus, dann nur lautlos.) */
  enabled: boolean;
  /** Effektiver Ruhe-Modus (nach Stumm/Ruhezeit/Block). */
  dnd: "silent" | "vibration" | "normal";
  /** Normale In-App-Meldung zeigen? (enabled UND nicht 'silent'.) */
  show: boolean;
  /** Ton abspielen? (enabled, 'normal', Töne an.) */
  sound: boolean;
  /** Vibrieren? (enabled, Modus 'vibration'.) */
  vibrate: boolean;
}

export interface NotifGateOpts {
  /** Chat-/Kontakt-/Gruppen-ID für die Ruhe-Modus-Auflösung (Stumm pro Chat). */
  chatId?: string | null;
  /** Absender-Geräte-ID, falls keine Chat-ID vorliegt (z.B. Kontakt-Anfrage). */
  senderDeviceId?: string | null;
  /** Von außen erzwungene Stummschaltung (z.B. pro-Haus/Raum stumm) → wie 'silent'. */
  muted?: boolean;
}

/**
 * Entscheidet für eine LIVE empfangene Kategorie, ob/wie eine In-App-Meldung
 * erscheint. Alle Felder sind rein aus den lokalen Schaltern + Ruhe-Modus
 * abgeleitet — kein Server, kein Push-Inhalt.
 */
export function decideNotif(category: NotifCategory, opts: NotifGateOpts = {}): NotifDecision {
  const ns = loadNotifSettings();
  // 2943 (G MED 6): a call is not a notification (905x, Aras) — the service
  // worker and the native shell gate calls on `calls` ONLY. The open app now
  // does the same; before, master push off + calls on rang with the app
  // closed but showed no banner (and never accepted) with it open.
  const masterOk = category === "calls" || ns.push !== false;
  const enabled = masterOk && (ns as Record<NotifCategory, boolean>)[category] !== false;

  // Ruhe-Modus: ein von außen gereichtes `muted` (pro-Haus/Raum) ist die härteste
  // Quelle und zählt wie 'silent'; sonst die Chat-/Absender-Auflösung.
  const raw = opts.muted
    ? "silent"
    : getEffectiveDndForSender(opts.chatId ?? opts.senderDeviceId ?? null);
  const dnd: NotifDecision["dnd"] =
    raw === "silent" ? "silent" : raw === "vibration" ? "vibration" : "normal";

  const soundsOn = ns.sounds !== false;
  return {
    enabled,
    dnd,
    show: enabled && dnd !== "silent",
    sound: enabled && dnd === "normal" && soundsOn,
    vibrate: enabled && dnd === "vibration",
  };
}
