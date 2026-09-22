import { useCallback, useSyncExternalStore } from "react";
import { useTranslation } from "@/i18n/react";
import { getVerwalter } from "@/app/auth/identity";
import { guardianName } from "@/app/lib/guardian-name";
import { SPACES_CHANGED_EVENT } from "@/app/lib/spaces-events";
import {
  GUARDIAN_LOCKS_EVENT,
  guardianLockSetterId,
  isGuardianLocked,
  type GuardianLockCategory,
} from "@/app/lib/guardian-locks";
import {
  GUARDIAN_SETTING_UNREADABLE_EVENT,
  unreadableCategoryKey,
} from "@/app/lib/guardian-setting-unreadable";

/**
 * Verwalter-Sperre einer Einstellung — die EINE Frage, die jede Einstellungs-
 * Fläche beim Kind stellt (989): „darf ich das hier überhaupt bedienen, und wer
 * hat es festgelegt?"
 *
 * Jede Seite, die eine der Verwalter-Kategorien anzeigt, fragt AUSSCHLIESSLICH
 * diesen Hook — nicht die localStorage-Schlüssel und nicht `isChildLocked()`
 * direkt. So sieht ein gesperrter Schalter überall gleich aus und eine neue
 * Fläche kann die Sperre nicht „vergessen".
 *
 * Der Name des Verwalters wird HIER aufgelöst (aus dem lokalen Kontakt-Eintrag)
 * und nirgends gespeichert — im Speicher liegt nur die Geräte-ID. Ist niemand
 * namentlich bekannt oder gibt es zwei Verwalter ohne Merker, bleibt es beim
 * allgemeinen „von deinem Verwalter".
 *
 * Live: re-rendert bei eingehender Verwalter-Zustellung, bei FSK-Wechsel (ab 12
 * endet jede Sperre) und beim Lösen der Verwalter-Verknüpfung.
 */
export interface GuardianLockInfo {
  /** Der Schalter/die Auswahl ist gesperrt — sichtbar, aber nicht bedienbar. */
  locked: boolean;
  /** Fertiger Hinweis-Text (was gilt + wer es gesetzt hat), sonst `null`. */
  hint: string | null;
  /** Nur der Teil „wer es gesetzt hat" („Eingestellt von Mama."), sonst `null`. */
  by: string | null;
  /**
   * 1979f: Ein Verwalter-Paket dieser Kategorie liegt hier und diese Fassung
   * kann es nicht lesen (0.1.89). Der Satz dazu steht im selben Kasten wie der
   * Sperr-Hinweis — ein zweiter Kasten daneben trüge weniger als jeder für sich
   * (0.1.59). Steht auch ohne Sperre: dann trägt der Kasten ihn allein.
   */
  waiting: boolean;
  /** Der Warte-Satz, sonst `null`. Wortlaut aus 0.1.89. */
  waitingHint: string | null;
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(GUARDIAN_SETTING_UNREADABLE_EVENT, onChange);
  window.addEventListener(GUARDIAN_LOCKS_EVENT, onChange);
  window.addEventListener("aregoland-fsk-updated", onChange);
  window.addEventListener("aregoland-child-settings-changed", onChange);
  window.addEventListener("aregoland-child-settings-update", onChange);
  window.addEventListener("aregoland-family-refresh", onChange);
  // `visible_spaces` hängt an den Mitglieder-Listen der Häuser (1774).
  window.addEventListener(SPACES_CHANGED_EVENT, onChange);
  return () => {
    window.removeEventListener(GUARDIAN_SETTING_UNREADABLE_EVENT, onChange);
    window.removeEventListener(SPACES_CHANGED_EVENT, onChange);
    window.removeEventListener(GUARDIAN_LOCKS_EVENT, onChange);
    window.removeEventListener("aregoland-fsk-updated", onChange);
    window.removeEventListener("aregoland-child-settings-changed", onChange);
    window.removeEventListener("aregoland-child-settings-update", onChange);
    window.removeEventListener("aregoland-family-refresh", onChange);
  };
}

/**
 * 1979f: Liegt für diese Kategorie ein Paket, das diese Fassung nicht lesen
 * kann? Als Zeichenkette gelesen, damit der Schnappschuss gleich bleibt,
 * solange sich nichts ändert (`useSyncExternalStore` vergleicht per Identität).
 */
function useWaitingForUpdate(kategorie: string): boolean {
  const getSnapshot = useCallback(() => unreadableCategoryKey(), []);
  const key = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return key.split("\u0000").includes(kategorie);
}

export function useGuardianLock(kategorie: GuardianLockCategory): GuardianLockInfo {
  const { t } = useTranslation();
  const getSnapshot = useCallback(() => isGuardianLocked(kategorie), [kategorie]);
  const locked = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const waiting = useWaitingForUpdate(kategorie);
  // 0.1.89: derselbe Satz für alle drei Gründe (neuere Fassung, unbekannte
  // Kategorie, unlesbarer Wert) — welcher es war, steht nirgends. Er nennt die
  // Einstellung nicht, und er nennt den Verwalter nur als Rolle.
  const waitingHint = waiting ? t("settings.guardianLock.waitingForUpdate") : null;

  if (!locked) return { locked: false, hint: null, by: null, waiting, waitingHint };

  const guardians = getVerwalter();
  const name = guardianName(guardianLockSetterId(kategorie, guardians), guardians);
  const by = name
    ? t("settings.guardianLock.byNamed", { name })
    : t("settings.guardianLock.by");
  return { locked: true, hint: `${t(`settings.guardianLock.${kategorie}`)} ${by}`, by, waiting, waitingHint };
}
