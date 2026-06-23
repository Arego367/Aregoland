// Aufgabe 80: Verwalter-Einstellungen fürs Kinderkonto wirklich anwenden.
//
// Der Verwalter wählt einen Wert (FamilyTab). Die Zustellung läuft als
// `child_settings_update`-Paket ans Kind-Gerät — live per Server-Relay UND (483h)
// über die lokal gehaltene Verwalter→Kind-Outbox (Hold-und-Pull, Inbox-Relay,
// guardian-delivery-outbox.ts), die ein offline verpasstes Update nachstellt, bis
// das Kind quittiert. Der frühere Server-Offline-Puffer (`guardian_settings_sync`)
// ist ENTFERNT (eiserne Regel). `applyGuardianSetting()` ist die EINE Stelle, die
// die Übernahme auf dem Kind-Gerät erledigt — egal über welchen Zustellweg.
import i18n from "@/i18n/i18n";
import { saveVisibleSpaceIds } from "@/app/lib/calendar-proposals";
import { LANGUAGE_CODES } from "@/app/lib/languages";
import { decryptGuardianSettingPayload } from "@/app/lib/guardian-settings-crypto";
import { applyGuardianFsk } from "@/app/auth/fsk";
import { saveGuardianQuietHours, type QuietHoursSettings } from "@/app/lib/quiet-hours";
import { setCallDiagnosticsEnabled } from "@/app/lib/call-diagnostics";
import { DIAG_PROBES, setProbeEnabled } from "@/app/lib/diagnostics";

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

// 469: ChildVisibility/DEFAULT_CHILD_VISIBILITY entfernt — den Online-Status
// (und damit das Verwalter-Verbergen) gibt es nicht mehr.

/** Kategorien, die der Verwalter setzen darf und die hier angewendet werden. */
export const GUARDIAN_SETTING_CATEGORIES = [
  "language",
  "start_screen",
  "notifications",
  "quiet_hours",
  "visible_spaces",
  "fsk",
  "room_likes",
  "call_diagnostics",
  "diagnostics",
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
      // 469: case "visibility" entfernt — Online-Status gibt es nicht mehr.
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
      case "room_likes": {
        // 552h: EU-Leitlinie 6.3.1.9 — Like-/Upvote-Zähler im Haus sind für
        // Kind-Konten per Default aus; der Verwalter schaltet sie hier bewusst
        // frei ("true") oder wieder zu. Gelesen von areChildRoomLikesBlocked()
        // (child-lock); das Event hält den Haus-Feed live (SpacesScreen).
        const enabled = (payload ?? "").trim() === "true";
        localStorage.setItem("aregoland_child_room_likes", enabled ? "true" : "false");
        window.dispatchEvent(new Event("aregoland-room-likes-changed"));
        return true;
      }
      case "call_diagnostics": {
        // 564a: Anruf-Diagnose ist standardmäßig AUS. Bei Kind-Konten schaltet der
        // Verwalter sie bewusst frei ("true") oder wieder zu. setCallDiagnosticsEnabled
        // schreibt denselben Schlüssel, den die App liest (isCallDiagnosticsEnabled),
        // und feuert das UI-Event (CALL_DIAG_ENABLED_EVENT) für die Diagnose-Karte.
        const enabled = (payload ?? "").trim() === "true";
        setCallDiagnosticsEnabled(enabled);
        return true;
      }
      case "diagnostics": {
        // 564b: Die weiteren Diagnose-Sonden (Verbindung, Push, Geräte-Abgleich)
        // sind standardmäßig AUS. Bei Kind-Konten schaltet der Verwalter sie
        // bewusst gemeinsam frei ("true") oder wieder zu — ein Schalter für die
        // ganze Welle. Geteilt wird der Text weiterhin nur manuell am Kind-Gerät.
        const enabled = (payload ?? "").trim() === "true";
        for (const probe of DIAG_PROBES) setProbeEnabled(probe, enabled);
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
    case "visible_spaces":
      return "Dein Verwalter hat deine sichtbaren Kalender angepasst.";
    case "fsk":
      return "Dein Verwalter hat deine Altersfreigabe (FSK) angepasst.";
    case "room_likes":
      return "Dein Verwalter hat die Gefällt-mir-Knöpfe im Haus angepasst.";
    case "call_diagnostics":
      return "Dein Verwalter hat die Anruf-Diagnose angepasst.";
    case "diagnostics":
      return "Dein Verwalter hat die Diagnose angepasst.";
    default:
      return "Dein Verwalter hat eine Einstellung geändert.";
  }
}
