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
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(GUARDIAN_LOCKS_EVENT, onChange);
  window.addEventListener("aregoland-fsk-updated", onChange);
  window.addEventListener("aregoland-child-settings-changed", onChange);
  window.addEventListener("aregoland-child-settings-update", onChange);
  window.addEventListener("aregoland-family-refresh", onChange);
  // `visible_spaces` hängt an den Mitglieder-Listen der Häuser (1774).
  window.addEventListener(SPACES_CHANGED_EVENT, onChange);
  return () => {
    window.removeEventListener(SPACES_CHANGED_EVENT, onChange);
    window.removeEventListener(GUARDIAN_LOCKS_EVENT, onChange);
    window.removeEventListener("aregoland-fsk-updated", onChange);
    window.removeEventListener("aregoland-child-settings-changed", onChange);
    window.removeEventListener("aregoland-child-settings-update", onChange);
    window.removeEventListener("aregoland-family-refresh", onChange);
  };
}

export function useGuardianLock(kategorie: GuardianLockCategory): GuardianLockInfo {
  const { t } = useTranslation();
  const getSnapshot = useCallback(() => isGuardianLocked(kategorie), [kategorie]);
  const locked = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  if (!locked) return { locked: false, hint: null, by: null };

  const guardians = getVerwalter();
  const name = guardianName(guardianLockSetterId(kategorie, guardians), guardians);
  const by = name
    ? t("settings.guardianLock.byNamed", { name })
    : t("settings.guardianLock.by");
  return { locked: true, hint: `${t(`settings.guardianLock.${kategorie}`)} ${by}`, by };
}
