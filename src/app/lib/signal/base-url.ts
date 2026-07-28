/**
 * Adresse des Signaling-Servers (HTTP) — eine Quelle für alle Aufrufer.
 *
 * Vorrang hat die gebaute Konfiguration (`VITE_SIGNALING_URL_HTTP`); sonst
 * liegt der Server auf demselben Ursprung wie die App.
 *
 * Warum als Funktion statt als roher Ausdruck im Modul-Kopf: Vier Module haben
 * denselben Ausdruck beim LADEN ausgewertet und dabei `window` angefasst. In
 * einer Umgebung ohne Fenster (Node — also jeder Smoke-Test, der irgendwo tief
 * in der Import-Kette an einem dieser Module hängt) stirbt damit schon der
 * Import, bevor eine einzige Zeile Test läuft. Genau daran ist das
 * Kern-Ablauf-Gate zerbrochen, als `spaces-domain` neu auf `app-helpers`/`crypto`
 * zeigte und darüber die Push-Module in einen reinen Funktions-Test zog. Ohne
 * Fenster gibt es hier schlicht keine Adresse ("") — die Push-Aufrufe sind
 * ohnehin alle best-effort und laufen nur im Browser.
 */
export function signalingBaseUrl(): string {
  const configured = (import.meta as any).env?.VITE_SIGNALING_URL_HTTP;
  if (configured) return configured;
  if (typeof window === 'undefined' || !window.location) return '';
  return `${window.location.protocol}//${window.location.host}`;
}
