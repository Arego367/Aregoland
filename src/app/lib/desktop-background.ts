/**
 * Aregoland — Hintergrund-Betrieb der PC-App (Aufgabe 907f).
 *
 * Zwei Schalter, beide gehören dem Nutzer (Aras' Entscheidung 907e — „wir
 * liefern nur ein Werkzeug"):
 *
 *   • `startWithSystem` — Aregoland startet mit dem PC.          Standard: an
 *   • `closeToTray`     — X schiebt in den Hintergrund (Symbol
 *                         bei der Uhr) statt zu beenden.        Standard: an
 *
 * Warum das hier steht: Die PC-App löst ihre Erinnerungen selbst aus, solange
 * sie läuft — ohne Netz, ohne Server. Liegt sie im Hintergrund, gilt das weiter.
 * Wer sie wirklich beendet, bekommt keine Erinnerung; das ist so gewollt und
 * bekommt bewusst keine Ersatzlösung („wie ein ausgeschaltetes Handy").
 *
 * Die Werte liegen NICHT im Browser-Speicher, sondern auf der Platte neben der
 * App (`desktop-behavior.json`): Das X-Verhalten muss schon feststehen, bevor
 * die Oberfläche geladen ist, und der Autostart wird bei jedem Start gegen den
 * gespeicherten Wunsch nachgezogen. Nichts davon geht je an den Server.
 *
 * Alles hier ist No-Op außerhalb der PC-Hülle — auf dem Handy gibt es weder ein
 * Symbol bei der Uhr noch einen Autostart, und im Browser erst recht nicht.
 */

import i18n, { deviceLanguage, i18nReady, UNCHOSEN_LANGUAGE } from '@/i18n/i18n';
import { isDesktopShell } from './desktop-updater';

export interface DesktopBehavior {
  startWithSystem: boolean;
  closeToTray: boolean;
}

/** Dieselbe Vorgabe wie auf der Rust-Seite (`background.rs`). */
export const DESKTOP_BEHAVIOR_DEFAULTS: DesktopBehavior = {
  startWithSystem: true,
  closeToTray: true,
};

async function invokeDesktop<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

/**
 * Aktuellen Stand holen. Außerhalb der PC-Hülle (und wenn die Hülle älter ist
 * als dieser Befehl) kommt die Vorgabe zurück — nie ein Fehler, die
 * Einstellungs-Seite soll immer etwas anzeigen können.
 */
export async function loadDesktopBehavior(): Promise<DesktopBehavior> {
  if (!isDesktopShell()) return { ...DESKTOP_BEHAVIOR_DEFAULTS };
  try {
    const value = await invokeDesktop<DesktopBehavior | null>('desktop_get_behavior');
    return {
      startWithSystem: value?.startWithSystem ?? DESKTOP_BEHAVIOR_DEFAULTS.startWithSystem,
      closeToTray: value?.closeToTray ?? DESKTOP_BEHAVIOR_DEFAULTS.closeToTray,
    };
  } catch {
    return { ...DESKTOP_BEHAVIOR_DEFAULTS };
  }
}

/**
 * Beide Schalter setzen. Die Hülle speichert sie und zieht den Autostart beim
 * Betriebssystem sofort nach.
 *
 * @returns false, wenn die Hülle es nicht übernehmen konnte — dann darf die
 *   Oberfläche den Schalter NICHT als gesetzt anzeigen (sonst stünde dort
 *   „startet mit dem PC", während nichts eingetragen ist).
 */
export async function saveDesktopBehavior(value: DesktopBehavior): Promise<boolean> {
  if (!isDesktopShell()) return false;
  try {
    await invokeDesktop<void>('desktop_set_behavior', {
      startWithSystem: value.startWithSystem,
      closeToTray: value.closeToTray,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Das Fenster nach vorn holen, WENN die App im Hintergrund liegt.
 *
 * Ruft die fällige Erinnerung auf: Eine Meldung im versteckten Fenster sieht
 * niemand. Ist das Fenster ohnehin offen, passiert nichts — ein Fokus-Klau
 * mitten im Tippen wäre schlimmer als die Meldung selbst.
 *
 * @returns true, wenn wirklich hervorgeholt wurde.
 */
export async function presentDesktopWindow(): Promise<boolean> {
  if (!isDesktopShell()) return false;
  try {
    return await invokeDesktop<boolean>('desktop_present_window');
  } catch {
    return false;
  }
}

/**
 * 6785: tell the shell which language the app speaks — its tray menu („Open",
 * „Quit") follows, also at the next start before a page has loaded. A shell
 * older than this command keeps its menu.
 *
 * Called once by the start (main-app.tsx), before the language screen, and it
 * stays for the page's life. Asked is what i18n speaks, not what is stored: the
 * first choice is stored only after `languageChanged` has fired.
 */
export function setupTrayLanguage(): void {
  if (!isDesktopShell()) return;
  const push = () => {
    const language = i18n.language === UNCHOSEN_LANGUAGE ? deviceLanguage() : i18n.language;
    void invokeDesktop<void>('desktop_set_language', { language }).catch(() => { /* older shell */ });
  };
  void i18nReady.then(push, () => {});
  i18n.on('languageChanged', push);
}
