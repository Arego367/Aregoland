/**
 * Aregoland — Desktop-Selbst-Updater (Aufgabe 493).
 *
 * Schmale Brücke zum offiziellen Tauri-Updater-Plugin. Nur die installierte
 * Desktop-Hülle hat den Updater.
 *
 * ACHTUNG, Stolperstein: `isTauri()` allein reicht als Schranke NICHT — seit die
 * Android-Hülle ebenfalls auf Tauri läuft, ist `isTauri()` DORT AUCH wahr. Das
 * Updater-Plugin ist auf Android aber gar nicht eingebaut (`#[cfg(desktop)]` in
 * `desktop/src-tauri/src/lib.rs`; die Mobil-Hülle wird über den Play Store
 * aktualisiert). Ein Aufruf lief dort also ins Leere und endete als generischer
 * Fehler — die Einstellungs-Karte zeigte „Prüfe deine Internetverbindung",
 * obwohl das Gerät online war und die Suche schlicht nie funktionieren konnte.
 * Darum schließt {@link isDesktopShell} die native Hülle ausdrücklich aus.
 *
 * WAS DER UPDATER MACHT (nur die Hülle, nicht der Web-Inhalt):
 *   - `getShellVersion()`  liefert die Version der installierten .exe.
 *   - `checkForShellUpdate()` fragt den Server-Endpoint (tauri.conf.json →
 *     plugins.updater.endpoints = https://app.aregoland.eu/api/desktop-update)
 *     und gibt das Update-Objekt zurück, falls eine neuere, SIGNIERTE Version
 *     bereitliegt — sonst null. Die Signatur prüft das Plugin gegen den
 *     Public-Key aus der Config; ein gefälschtes Setup wird abgelehnt.
 *   - `installShellUpdate()` lädt + installiert das Setup und startet die App
 *     neu. Windows zeigt dabei einmal seine normale UAC-Abfrage — voll lautlos
 *     geht bei Windows nicht.
 *
 * EINSTELLUNGEN (lokal, pro Gerät — kein Server):
 *   - autoCheck   (Default an):  beim Start im Hintergrund nach Updates suchen
 *                                und melden ("Update verfügbar"-Banner).
 *   - autoInstall (Default aus):  gefundenes Update sofort + ohne Nachfrage
 *                                 herunterladen, installieren und neu starten.
 *
 * Der Inhalt der App (alle Bildschirme) aktualisiert sich davon unabhängig
 * weiter von selbst. Hier geht es ausschließlich um die native Hülle.
 *
 * ACHTUNG, hier stand bis 1414 ein falscher GRUND: „weil er live von
 * app.aregoland.eu geladen wird". Das stimmt seit Weg A (799v) nicht mehr — die
 * Oberfläche ist ein EINGEBETTETES lokales Bundle (Origin tauri.localhost), der
 * `remote.urls`-Eintrag ist weg. Aktuell bleibt der Inhalt trotzdem, aber über
 * einen anderen Weg: den OTA-Kanal (799aa, `ota_downloader.rs`) — die Hülle holt
 * beim Start ein SIGNIERTES Bundle (`/version` → `shellBundleUrl`) und serviert
 * es beim nächsten Start.
 *
 * Warum der Unterschied zählt und nicht Wortklauberei ist: Wer „live geladen"
 * liest, sucht bei einem veralteten Bildschirm am Web-Server; wer „eingebettet"
 * liest (tauri.conf.json → `frontendDist`), hält die Hülle für dauerhaft
 * eingefroren und baut einen Release, der nichts ändert. Beides ist in 1414ck
 * passiert — aus derselben Datei, nur zwei verschiedene Stellen davon gelesen.
 * Richtig ist: eingebettet, aber über OTA aktuell gehalten.
 */

import { isTauri } from './tauri-bridge';
import { isNativeShell } from './native/bridge';
import { isAppleDesktopShell } from './native/apple-desktop';
import { leaveForShellRestart } from './native/shell-restart';
import { writeLocal, localKey } from "@/app/lib/local-store";

const AUTO_CHECK_KEY = localKey("aregoland_desktop_auto_check", {
  stays: "device",
  why: "Die Update-Prüfung der Desktop-Hülle betrifft nur diese Installation.",
});
const AUTO_INSTALL_KEY = localKey("aregoland_desktop_auto_install", {
  stays: "device",
  why: "Die Auto-Installation der Desktop-Hülle betrifft nur diese Installation.",
});

/** Event, das eine gefundene neue Hüllen-Version meldet (siehe DesktopUpdateBanner). */
export const DESKTOP_UPDATE_EVENT = 'aregoland:desktop-update-available';

/** Minimal-Form des Tauri-Update-Objekts, das wir hier nutzen. */
export interface ShellUpdate {
  version: string;
  downloadAndInstall: (onEvent?: (e: unknown) => void) => Promise<void>;
}

/**
 * True NUR in der Tauri-Desktop-Hülle (Windows/Linux; nicht die Apple-App auf dem Mac, 4726).
 *
 * Die Android-Hülle läuft ebenfalls auf Tauri, hat aber keinen Updater — sie
 * muss hier ausdrücklich raus (siehe Datei-Kopf). `isNativeShell()` ist genau
 * dann wahr, wenn die Hülle `platform: 'android'` oder (iPhone-App, 3375ab)
 * `'ios'` gemeldet hat; auf PC-Tauri liefert derselbe Stub bewusst „kein
 * Telefon-Shell".
 */
export function isDesktopShell(): boolean {
  if (!isTauri()) return false;
  const phoneShell = isNativeShell();
  // 4726: the Apple app on the Mac answers `shell_info` with null like the PC
  // shell, but it is not the Tauri PC shell — it knows none of its `desktop_*`
  // commands („command desktop_get_root_folder not found" on the grandparents'
  // Mac), no updater and no window behaviour. Its folder sync asks
  // `isDesktopFolderShell()` (nest/folder-shell-desktop.ts), not this.
  if (isAppleDesktopShell(typeof window === 'undefined' ? null : window, phoneShell)) return false;
  return !phoneShell;
}

// Das zuletzt gefundene Update — von der Start-Prüfung gesetzt, vom Banner
// abgeholt (das Update-Objekt lässt sich nicht über ein CustomEvent
// transportieren, darum hier gehalten).
let pendingUpdate: ShellUpdate | null = null;

/** Das aus der Start-Prüfung gemerkte Update (oder null). */
export function getPendingShellUpdate(): ShellUpdate | null {
  return pendingUpdate;
}

/** „Beim Start automatisch nach Updates suchen" — Default an. */
export function isAutoCheckEnabled(): boolean {
  return localStorage.getItem(AUTO_CHECK_KEY) !== 'false';
}

export function setAutoCheckEnabled(on: boolean): void {
  writeLocal(AUTO_CHECK_KEY, on ? 'true' : 'false');
}

/** „Gefundene Updates vollautomatisch installieren" — Default aus. */
export function isAutoInstallEnabled(): boolean {
  return localStorage.getItem(AUTO_INSTALL_KEY) === 'true';
}

export function setAutoInstallEnabled(on: boolean): void {
  writeLocal(AUTO_INSTALL_KEY, on ? 'true' : 'false');
}

/** Version der installierten Hülle (z.B. "0.3.0"). null außerhalb von Tauri. */
export async function getShellVersion(): Promise<string | null> {
  if (!isTauri()) return null;
  const mod = await import('@tauri-apps/api/app');
  return await mod.getVersion();
}

/**
 * Nach einem Hüllen-Update suchen. Gibt das Update-Objekt zurück, wenn eine
 * neuere signierte Version bereitliegt, sonst null. Wirft bei Netz-/Server-
 * Fehlern — die Aufrufer behandeln das als „konnte nicht prüfen", NICHT als
 * Grund zum Sperren (offline-zuerst).
 */
export async function checkForShellUpdate(): Promise<ShellUpdate | null> {
  if (!isTauri()) return null;
  const mod = await import('@tauri-apps/plugin-updater');
  const update = await mod.check();
  if (!update) return null;
  return update as unknown as ShellUpdate;
}

/**
 * Update herunterladen, installieren und die App neu starten. Der Aufrufer
 * sollte vorher eine "wird installiert …"-Anzeige zeigen — danach verlässt die
 * Seite die App, und die Neustart-Seite startet den Prozess neu (4980).
 */
export async function installShellUpdate(update: ShellUpdate): Promise<void> {
  await update.downloadAndInstall();
  // 4980: the page ends first, then the restart page asks the shell — a
  // restart from here left this page running on and holding the app lock.
  leaveForShellRestart();
}

/**
 * Beim App-Start einmalig im Hintergrund prüfen (nur in der Desktop-Hülle und
 * nur wenn autoCheck an ist). Findet sich ein Update:
 *   - autoInstall an  → sofort installieren + neu starten.
 *   - autoInstall aus → `DESKTOP_UPDATE_EVENT` feuern, damit der Banner es
 *                       meldet (1 Klick zum Installieren).
 * Fehler werden geschluckt (offline ist kein Fehlerfall für den Nutzer).
 */
export async function runStartupShellUpdateCheck(): Promise<void> {
  if (!isTauri() || !isAutoCheckEnabled()) return;
  try {
    const update = await checkForShellUpdate();
    if (!update) return;
    if (isAutoInstallEnabled()) {
      await installShellUpdate(update);
      return;
    }
    pendingUpdate = update;
    window.dispatchEvent(
      new CustomEvent(DESKTOP_UPDATE_EVENT, { detail: { version: update.version } }),
    );
  } catch (err) {
    console.warn('[Desktop-Updater-493] Start-Prüfung fehlgeschlagen:', err);
  }
}
