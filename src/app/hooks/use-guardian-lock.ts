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
  safeStateCategoryKey,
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
  /**
   * 1979ar: An DIESER Kategorie hat die App selbst den strengsten Wert
   * geschrieben, weil sie ein Paket nicht lesen konnte. Dann darf der Kasten
   * nicht mehr sagen, der Verwalter habe das entschieden, und erst recht nicht,
   * WER — gemessen war beides falsch (1979am): „Eingestellt von Mama." an einem
   * Kalender, den Mama gerade sichtbar gemacht hatte, und Stufe 0, wo Mama 6
   * gesetzt hatte. Stattdessen sagt der Kasten, dass die App gewählt hat.
   */
  atSafeState: boolean;
  /** Der Satz dazu, sonst `null`. Wortlaut aus 0.1.89. */
  safeStateHint: string | null;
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

/** 1979ar: Hat die App an dieser Kategorie selbst den strengsten Wert gesetzt? */
function useAtSafeState(kategorie: string): boolean {
  const getSnapshot = useCallback(() => safeStateCategoryKey(), []);
  const key = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return key.split("\u0000").includes(kategorie);
}

export function useGuardianLock(kategorie: GuardianLockCategory): GuardianLockInfo {
  const { t } = useTranslation();
  const getSnapshot = useCallback(() => isGuardianLocked(kategorie), [kategorie]);
  const locked = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const waiting = useWaitingForUpdate(kategorie);
  const atSafeState = useAtSafeState(kategorie);
  const safeStateHint = atSafeState ? t("settings.guardianLock.ownSafeState") : null;
  // 0.1.89: derselbe Satz für alle drei Gründe (neuere Fassung, unbekannte
  // Kategorie, unlesbarer Wert) — welcher es war, steht nirgends. Er nennt die
  // Einstellung nicht, und er nennt den Verwalter nur als Rolle.
  const waitingHint = waiting ? t("settings.guardianLock.waitingForUpdate") : null;

  if (!locked) return { locked: false, hint: null, by: null, waiting, waitingHint, atSafeState, safeStateHint };

  const guardians = getVerwalter();
  const name = guardianName(guardianLockSetterId(kategorie, guardians), guardians);
  const by = name
    ? t("settings.guardianLock.byNamed", { name })
    : t("settings.guardianLock.by");
  // 1979ar: Am selbstgesetzten strengsten Wert fallen BEIDE weg — der Satz, der
  // dem Verwalter die Entscheidung zuschreibt, und der Name darunter. An seine
  // Stelle tritt `safeStateHint`; der Kasten setzt sie zusammen.
  if (atSafeState) return { locked: true, hint: null, by: null, waiting, waitingHint, atSafeState, safeStateHint };
  return { locked: true, hint: `${t(`settings.guardianLock.${kategorie}`)} ${by}`, by, waiting, waitingHint, atSafeState, safeStateHint };
}
