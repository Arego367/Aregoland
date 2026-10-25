/**
 * Aregoland — die Fassung, in der die App gerade läuft (Deckblatt 1003).
 *
 * Seit Aras' Umstellung zählt JEDE FASSUNG für sich: Windows kann bei 0.0.8
 * stehen, während Android bei 0.0.44 ist. Für die Fehlersuche reicht die Zahl
 * der Oberfläche darum nicht mehr — sie ist in allen Fassungen dieselbe, weil
 * es derselbe Code ist und er sich selbst aktualisiert. Nur die Hülle drumherum
 * kommt aus dem Store und trägt die Fassungs-Zahl.
 *
 * Diese Datei beantwortet die eine Frage „welche Hülle ist das, und welche
 * Nummer hat sie?" für alle drei Welten:
 *
 *   Android-Hülle : aus der gecachten ShellInfo (`versionName`) — synchron da,
 *                   sie wird beim App-Start ohnehin einmal geholt.
 *   PC-Hülle      : über Tauris eigenes `getVersion()` (der `version`-Wert, den
 *                   das Release-Skript der Fassung vor dem Bau setzt).
 *   Browser / PWA : es gibt keine Hülle — dann gibt es auch keine Fassung, und
 *                   die Oberfläche zeigt die Zeile gar nicht erst.
 *
 * KEIN neues Fremd-Paket dafür. Das System steht in der Kennung des Webviews;
 * `@tauri-apps/plugin-os` wäre eine zusätzliche Abhängigkeit für eine Zeile
 * Text und ist bewusst nicht eingebaut.
 */

import { isTauri } from './tauri-bridge';
import { getShellInfo } from './native/bridge';

export interface EditionInfo {
  /** Anzeige-Name des Systems („Android", „Windows", „Linux") oder null, wenn
   *  wir es nicht sicher sagen können. Lieber nichts als etwas Falsches. */
  system: string | null;
  /** Sichtbare Nummer dieser Fassung, z.B. „0.0.48". */
  version: string;
}

/**
 * System-Name der PC-Hülle aus der Webview-Kennung.
 *
 * ACHTUNG, Falle: Android meldet in der Kennung ebenfalls „Linux" (Android IST
 * Linux). Diese Funktion wird darum NUR aufgerufen, nachdem die Android-Hülle
 * schon ausgeschlossen ist — sonst hieße jedes Handy „Linux". Damit die Falle
 * auch dann nicht zuschnappt, wenn jemand sie später woanders aufruft, fängt
 * sie „Android" hier zusätzlich selbst ab.
 *
 * Erkennt sie nichts, gibt sie null zurück; dann steht nur die Zahl da — lieber
 * gar kein System als ein falsches.
 *
 * Exportiert, weil genau diese Zuordnung die Stelle ist, an der man sich irren
 * kann (der Smoke, der sie festnagelte, fiel im Schnitt 2870a69d).
 */
export function systemNameFromUserAgent(ua: string): string | null {
  const s = String(ua || '');
  if (/Android/i.test(s)) return null; // nie über die Kennung — siehe oben
  if (/Windows/i.test(s)) return 'Windows';
  if (/Mac OS X|Macintosh/i.test(s)) return 'macOS';
  if (/Linux|X11/i.test(s)) return 'Linux';
  return null;
}

function pcSystemName(): string | null {
  return systemNameFromUserAgent(
    typeof navigator !== 'undefined' ? String(navigator.userAgent || '') : '',
  );
}

/**
 * Die Fassung, in der diese App läuft — oder null im Browser und in der ans
 * Gerät gehefteten Web-Fassung, wo es keine Hülle gibt.
 */
export async function getEditionInfo(): Promise<EditionInfo | null> {
  // Android zuerst: die Hülle meldet ihren versionName selbst, und sie muss vor
  // der PC-Erkennung abgefangen werden (siehe pcSystemName).
  const shell = getShellInfo();
  if (shell) {
    return { system: shell.platform === 'ios' ? 'iOS' : 'Android', version: shell.versionName };
  }

  if (!isTauri()) return null; // Browser / PWA — keine Hülle, keine Fassung.

  try {
    const mod = await import('@tauri-apps/api/app');
    const version = await mod.getVersion();
    if (!version) return null;
    return { system: pcSystemName(), version };
  } catch {
    // Hülle ohne die App-Schnittstelle (sehr alte Fassung) — dann lieber keine
    // Zeile als eine leere.
    return null;
  }
}

/** Fertiger Anzeige-Text, z.B. „Windows v0.0.48" oder „v0.0.48". */
export function formatEdition(info: EditionInfo): string {
  return info.system ? `${info.system} v${info.version}` : `v${info.version}`;
}

/**
 * 3832b: the PC shell's edition („Windows v0.0.59") for the diagnostics head,
 * which is built synchronously. The PC shell has no ShellInfo, so the head
 * said „Browser/PWA" for the Windows app (#141). Learnt once at start
 * ({@link primePcEdition}); null in the browser, in the Android/iPhone shell
 * (they carry their own ShellInfo) and until the shell answered.
 */
let pcEdition: string | null = null;

/** Asks the PC shell once for its edition; a no-op outside the PC shell. */
export function primePcEdition(): void {
  if (pcEdition !== null || getShellInfo() || !isTauri()) return;
  void getEditionInfo()
    .then((info) => { if (info && !getShellInfo()) pcEdition = formatEdition(info); })
    .catch(() => {});
}

/** The PC shell's edition as learnt by {@link primePcEdition}, or null. */
export function pcEditionLabel(): string | null {
  return pcEdition;
}
