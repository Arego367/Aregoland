import { useCallback, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { areLinksAllowed, linkBlockedHintKey, ALLOW_LINKS_EVENT } from "@/app/lib/allow-links";
import { showAppToast } from "@/app/lib/app-toast";

/**
 * Zentraler React-Hook für den „Links erlauben"-Schalter (838b). Jede Fläche, die
 * Links klickbar darstellt (Chat-Autolink, der FormattedText-Markdown-Renderer,
 * gescannte QR-Links, …), fragt AUSSCHLIESSLICH diesen Hook — nicht die
 * localStorage-Schlüssel direkt. So trifft {@link areLinksAllowed} die Entscheidung
 * an EINER Stelle; eine neue link-anzeigende Fläche muss nur den Hook aufrufen und
 * kann den Schalter nicht „vergessen".
 *
 * Live: re-rendert bei Selbst-Umschalten, eingehendem Geräteabgleich UND Verwalter-
 * Zustellung (alle feuern {@link ALLOW_LINKS_EVENT}) sowie bei FSK-Wechsel (der die
 * Verwalter-Sperre eines Kindes beginnen/enden lässt).
 */
function subscribe(onChange: () => void): () => void {
  window.addEventListener(ALLOW_LINKS_EVENT, onChange);
  window.addEventListener("aregoland-fsk-updated", onChange);
  return () => {
    window.removeEventListener(ALLOW_LINKS_EVENT, onChange);
    window.removeEventListener("aregoland-fsk-updated", onChange);
  };
}

export function useLinksAllowed(): boolean {
  // getServerSnapshot liest denselben Zustand wie der Client (der reine SPA-Client
  // ruft ihn ohnehin nie; er greift nur bei renderToStaticMarkup, z.B. im Test).
  return useSyncExternalStore(subscribe, areLinksAllowed, areLinksAllowed);
}

/**
 * 838d: Liefert die Aktion für „ein ausgeschalteter Link wurde angetippt" — zeigt
 * den zentralen Hinweis (AppToast, 0.1.20) mit der passenden Botschaft (Selbst-Weg
 * zur Einstellung bzw. bei einem FSK-0/6-Kind „Dein Verwalter kann das einschalten").
 * Der Flut-Schutz des Toasts entdoppelt wiederholte Taps von selbst.
 */
export function useLinkBlockedHint(): () => void {
  const { t } = useTranslation();
  return useCallback(() => {
    showAppToast({ text: t(linkBlockedHintKey()), type: "info", durationMs: 5000 });
  }, [t]);
}
