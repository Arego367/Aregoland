/**
 * Gemeinsame Anzeige-Teile der Geräte-Listen (Aufgabe 941, Schritt B).
 *
 * Geräte werden an mehreren Stellen gelistet — die eigenen unter Wolke → Geräte
 * & Sicherung, die eines Kindes in der Verwalter-Sicht. Symbol, Art-Wort und die
 * „zuletzt gesehen"-Zeile kommen für alle aus DIESER Datei, damit dieselbe Sache
 * nicht an zwei Orten auseinanderläuft.
 *
 * Nur Nachschlage-Werk, kein eigener Oberflächen-Baustein: gezeichnet wird
 * weiterhin mit `SectionTile`, `CollapsibleSection`, `StatusCard` und
 * `ActionRow` aus `0 App Module.md`.
 */

import { appLocale } from "@/app/lib/clock-format";
import { Laptop, Monitor, MonitorSmartphone, Smartphone, type LucideIcon } from "lucide-react";
import type { DeviceKind } from "@/app/lib/device-profile";

/**
 * Symbol zur Geräte-Art. Das Wort steht IMMER daneben ({@link DeviceCard.art}) —
 * ein Symbol allein unterscheidet Windows nicht von Android.
 */
export function deviceKindIcon(kind: DeviceKind | null | undefined): LucideIcon {
  switch (kind) {
    case "android":
    case "ios":
      return Smartphone;
    case "windows":
    case "linux":
      return Monitor;
    case "macos":
      return Laptop;
    default:
      return MonitorSmartphone; // ohne Steckbrief: neutral, kein geratenes Symbol
  }
}

/**
 * „zuletzt gesehen"-Text aus dem lokalen Merkbuch. `null` heißt: dieses Gerät hat
 * jenes noch nie live gesehen — dann steht bewusst NICHTS da, statt eine Zeit zu
 * erfinden (es gibt keinen Server-Verlauf, aus dem man sie nehmen könnte).
 */
export function formatDeviceLastSeen(
  iso: string | null,
  t: (key: string, opts?: Record<string, unknown>) => string,
  locale: string,
): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const diff = Date.now() - ms;
  if (diff < 60_000) return t("settings.deviceSeenJustNow");
  if (diff < 3_600_000) return t("settings.deviceSeenMinutes", { count: Math.round(diff / 60_000) });
  if (diff < 86_400_000) return t("settings.deviceSeenHours", { count: Math.round(diff / 3_600_000) });
  try {
    return new Date(ms).toLocaleDateString(locale);
  } catch {
    return new Date(ms).toLocaleDateString(appLocale());
  }
}
