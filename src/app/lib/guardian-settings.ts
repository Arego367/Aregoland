// Aufgabe 80: Verwalter-Einstellungen fürs Kinderkonto wirklich anwenden.
//
// Der Verwalter wählt einen Wert (FamilyTab), der Server stellt ihn ans
// Kind-Gerät zu — live per WebSocket (`child_settings_update`) oder über die
// Offline-Nachhol-Schlange (`guardian_settings_sync`). Beide Zustellwege rufen
// hier `applyGuardianSetting()` auf, damit eine einzige Stelle die Übernahme
// auf dem Kind-Gerät erledigt (kein doppelter Code in Live- und Offline-Pfad).
import i18n from "@/i18n/i18n";
import { loadContacts } from "@/app/auth/contacts";
import { saveVisibleSpaceIds } from "@/app/lib/calendar-proposals";
import { LANGUAGE_CODES } from "@/app/lib/languages";
import { decryptGuardianSettingPayload } from "@/app/lib/guardian-settings-crypto";
import { applyGuardianFsk } from "@/app/auth/fsk";
import { saveGuardianQuietHours, type QuietHoursSettings } from "@/app/lib/quiet-hours";

// Start-Bildschirm-Auswahl — identische Whitelist wie die Migration in App.tsx
// und das eigene Start-Screen-Setting (StartScreenSettingsTab).
export const START_SCREENS = [
  "dashboard",
  "menschen",
  "calendar",
  "spaces",
  "discover",
  "world",
  "cloud",
] as const;
export type StartScreenId = (typeof START_SCREENS)[number];

export interface ChildNotifSettings {
  push: boolean;
  messages: boolean;
  calls: boolean;
  sounds: boolean;
}
export const DEFAULT_CHILD_NOTIF: ChildNotifSettings = {
  push: true,
  messages: true,
  calls: true,
  sounds: true,
};

export interface ChildVisibility {
  /** Online-Status vor den Kontakten verbergen. */
  hideOnline: boolean;
}
export const DEFAULT_CHILD_VISIBILITY: ChildVisibility = { hideOnline: false };

/** Kategorien, die der Verwalter setzen darf und die hier angewendet werden. */
export const GUARDIAN_SETTING_CATEGORIES = [
  "language",
  "start_screen",
  "notifications",
  "quiet_hours",
  "visibility",
  "visible_spaces",
  "fsk",
];

/**
 * Wendet eine vom Verwalter gesetzte Einstellung auf DIESEM (Kind-)Gerät an.
 * Schreibt in dieselben localStorage-Schlüssel, die der Rest der App liest —
 * dadurch wirkt die Einstellung echt (Sprache, Start-Screen, Push, Sichtbarkeit).
 * Gibt `true` zurück, wenn etwas angewendet wurde.
 */
export function applyGuardianSetting(kategorie: string, payload: string): boolean {
  try {
    switch (kategorie) {
      case "language": {
        const code = (payload ?? "").trim();
        if (!LANGUAGE_CODES.has(code)) return false;
        localStorage.setItem("aregoland_language", code);
        void i18n.changeLanguage(code);
        return true;
      }
      case "start_screen": {
        const screen = (payload ?? "").trim();
        if (!(START_SCREENS as readonly string[]).includes(screen)) return false;
        localStorage.setItem("aregoland_start_screen", screen);
        window.dispatchEvent(new Event("aregoland-start-screen-changed"));
        return true;
      }
      case "notifications": {
        const parsed = JSON.parse(payload);
        if (!parsed || typeof parsed !== "object") return false;
        const next: ChildNotifSettings = {
          push: !!parsed.push,
          messages: !!parsed.messages,
          calls: !!parsed.calls,
          sounds: !!parsed.sounds,
        };
        localStorage.setItem("aregoland_notifications", JSON.stringify(next));
        window.dispatchEvent(new Event("aregoland-notifications-changed"));
        return true;
      }
      case "quiet_hours": {
        // Aufgabe 446f: Der Verwalter setzt Ruhezeiten fürs Kind (Schule, Schlaf).
        // Das Kind kann sie sehen, aber nicht abschalten. saveGuardianQuietHours
        // schreibt in den separaten Verwalter-Schlüssel und stößt die Hintergrund-
        // Synchronisation (Android-Hülle / Service-Worker) an.
        const parsed = JSON.parse(payload);
        if (!parsed || typeof parsed !== "object") return false;
        const settings: QuietHoursSettings = {
          enabled: !!parsed.enabled,
          windows: Array.isArray(parsed.windows) ? parsed.windows : [],
        };
        saveGuardianQuietHours(settings);
        return true;
      }
      case "visibility": {
        const parsed = JSON.parse(payload);
        if (!parsed || typeof parsed !== "object") return false;
        const hideOnline = !!parsed.hideOnline;
        localStorage.setItem("aregoland_hide_online", hideOnline ? "true" : "false");
        // Präsenz sofort an die Kontakte melden (kein Reconnect nötig).
        const ws = (window as { __aregolandWs?: WebSocket }).__aregolandWs;
        if (ws && ws.readyState === 1) {
          const contacts = loadContacts();
          ws.send(
            JSON.stringify({
              type: "update_presence",
              hideOnlineStatus: hideOnline,
              watchIds: contacts.map((c: { deviceId: string }) => c.deviceId),
            }),
          );
        }
        window.dispatchEvent(new Event("aregoland-visibility-changed"));
        return true;
      }
      case "visible_spaces": {
        const parsed = JSON.parse(payload);
        if (!Array.isArray(parsed)) return false;
        saveVisibleSpaceIds(parsed.filter((x: unknown): x is string => typeof x === "string"));
        return true;
      }
      case "fsk": {
        // Aufgabe 369: Der Verwalter setzt FSK 0 oder 6 fürs Kind (ohne EUDI).
        // Nur diese beiden Stufen sind über diesen Weg erlaubt — 12/16/18 laufen
        // über EUDI. FSK 6 entsperrt die sozialen Bereiche, FSK 0 ist dicht.
        const level = (payload ?? "").trim();
        if (level !== "0" && level !== "6") return false;
        applyGuardianFsk(level === "6" ? 6 : 0);
        return true;
      }
      default:
        return false;
    }
  } catch {
    return false;
  }
}

/**
 * Aufgabe 154f: `payload_encrypted` ist jetzt echt Ende-zu-Ende verschlüsselt
 * (PWCv1 gegen den eigenen Identitäts-Schlüssel). Diese async-Hülle entschlüsselt
 * zuerst lokal mit dem eigenen Private-Key und reicht den Klartext an
 * `applyGuardianSetting`. Wird vom Live-Pfad (`use-child-actions`) und vom
 * Offline-Pfad (`use-inbox-listener`) genutzt — eine Stelle für beide Wege.
 * Ältere Klartext-Payloads (Übergang) erkennt der Decryptor und reicht sie durch.
 */
export async function applyGuardianSettingEncrypted(
  kategorie: string,
  payloadEncrypted: string,
  myPrivateKeyJwk: JsonWebKey,
  myDeviceId: string,
): Promise<boolean> {
  let plaintext: string;
  try {
    plaintext = await decryptGuardianSettingPayload(
      myPrivateKeyJwk,
      myDeviceId,
      payloadEncrypted,
    );
  } catch {
    // Entschlüsselung fehlgeschlagen (fremder Sender / beschädigt) — nicht anwenden.
    return false;
  }
  return applyGuardianSetting(kategorie, plaintext);
}

/** Kind-seitiger Bestätigungstext (einfache Sprache) je Kategorie. */
export function childSettingToastText(kategorie: string): string {
  switch (kategorie) {
    case "language":
      return "Dein Verwalter hat deine App-Sprache geändert.";
    case "start_screen":
      return "Dein Verwalter hat deinen Start-Bildschirm geändert.";
    case "notifications":
      return "Dein Verwalter hat deine Benachrichtigungen angepasst.";
    case "quiet_hours":
      return "Dein Verwalter hat deine Ruhezeiten angepasst.";
    case "visibility":
      return "Dein Verwalter hat deine Sichtbarkeit angepasst.";
    case "visible_spaces":
      return "Dein Verwalter hat deine sichtbaren Kalender angepasst.";
    case "fsk":
      return "Dein Verwalter hat deine Altersfreigabe (FSK) angepasst.";
    default:
      return "Dein Verwalter hat eine Einstellung geändert.";
  }
}
