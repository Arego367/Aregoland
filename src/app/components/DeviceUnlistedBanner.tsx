import { useEffect, useState } from "react";
import { UserX } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import { BannerEntry } from "./BannerRow";
import LiveRegion from "./LiveRegion";
import { DEVICE_UNLISTED_EVENT, isDeviceUnlisted } from "@/app/lib/device-unlisted";

/**
 * „Dieses Gerät steht nicht in der Geräte-Liste des Kontos" (Aufgabe 1131b, S6).
 *
 * App-weit, weil ein Hinweis, der nur in den Geräte-Einstellungen steht, S6
 * nicht einlöst: wer ausgesperrt ist, geht dort nicht von selbst hin. Ruhig
 * (P13): steht still da, blinkt nicht, blockiert nichts, hat keinen
 * Schließen-Knopf. Kein Wegklicken und keine Frist, weil er ein ZUSTAND ist —
 * er endet von selbst, sobald das eigene Gerät wieder in der Antwort steht.
 *
 * Sperrt nichts. Die App läuft normal weiter (die Notfall-Hilfe bleibt
 * erreichbar, R3); eine Sperre kommt allein aus dem signierten Widerruf-Flag
 * (`device-revocation.ts`), nie aus der unsignierten Registry-Antwort (S9/S10).
 *
 * Der Knopf führt auf den vorhandenen Weg zurück — dasselbe Ereignis, das der
 * Abgleich-Ausfall-Hinweis benutzt (`aregoland-open-device-settings`, App.tsx
 * öffnet die Geräte-Verwaltung). Kein neuer Weg, nur ein Zeiger auf den alten.
 *
 * EAA: `role="status"`/`aria-live="polite"` (kein `alert` — nichts ist gerade
 * passiert, es ist ein stehender Zustand), Icon dekorativ, Knopf per
 * Enter/Space, Touch-Ziel ≥ 44 px über `Button`.
 */
export default function DeviceUnlistedBanner() {
  const { t } = useTranslation();
  const [unlisted, setUnlisted] = useState(() => isDeviceUnlisted());

  useEffect(() => {
    const handler = () => setUnlisted(isDeviceUnlisted());
    window.addEventListener(DEVICE_UNLISTED_EVENT, handler);
    return () => window.removeEventListener(DEVICE_UNLISTED_EVENT, handler);
  }, []);

  // Der Ansage-Bereich (0.1.64) steht IMMER, auch wenn nichts anzusagen ist —
  // leer statt weg. Bis 1745c stand hier `return null`, und die Rolle kam erst
  // mit dem Banner herein: eine Sprachausgabe liest eine Live-Region nur vor,
  // wenn sich ihr INHALT ändert, während sie schon im Baum steht, und so blieb
  // der Banner beim Erscheinen stumm (gemessen, 1745f). Er erscheint mitten in
  // der Sitzung, darum zählt das hier (**R5**). Kein `return null` davor.
  return (
    <LiveRegion tone="polite">
      {unlisted && (
        // 1966ay: Ein Eintrag der Banner-Zeile, keine Karte mehr (0.1.79).
        <BannerEntry
          id="device-unlisted"
          tone="warning"
          icon={<UserX size={20} aria-hidden="true" />}
          title={t("settings.deviceUnlistedTitle")}
          description={t("settings.deviceUnlistedDesc")}
          actions={
            <Button
              size="sm"
              variant="secondary"
              onClick={() => window.dispatchEvent(new Event("aregoland-open-device-settings"))}
            >
              {t("settings.deviceUnlistedAction")}
            </Button>
          }
        />
      )}
    </LiveRegion>
  );
}
