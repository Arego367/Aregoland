/**
 * Aregoland — Netz-Art des Geräts: hängt es gerade am Mobilfunk?
 *
 * EINE Erkennung für alle Stellen, die im Mobilfunk zurückhaltender sein sollen —
 * der Netzwerk-Helfer (Card 2.4.23) und das selbsttätige Hochladen in die eigene
 * Wolke (Card 10.23). Beide fragen hier, damit sie sich für den Nutzer wie EINE
 * Sache verhalten und nicht wie zwei fremde Schalter mit eigener Meinung.
 *
 * BEST EFFORT — und darum im Zweifel NICHT bremsen: Die Network Information API
 * gibt es längst nicht überall (auf dem Desktop praktisch nie, in manchen
 * Browsern gar nicht). Ohne Auskunft lautet die Antwort „kein Mobilfunk", NIE
 * „vielleicht Mobilfunk". Wer bei unbekanntem Netz vorsichtshalber wartet,
 * schaltet die Sicherung auf genau den Geräten ab, die am zuverlässigsten
 * sichern — der Schutz wäre dann schlimmer als das Problem.
 */

interface NetworkInformationLike {
  type?: string;
  effectiveType?: string;
  addEventListener?: (type: string, cb: () => void) => void;
  removeEventListener?: (type: string, cb: () => void) => void;
}

function getConnection(): NetworkInformationLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as unknown as { connection?: NetworkInformationLike };
  return nav.connection ?? null;
}

/** Hängt dieses Gerät ERKANNT am Mobilfunk? Unbekannt = `false` (siehe oben). */
export function isOnCellular(): boolean {
  const conn = getConnection();
  if (!conn) return false;
  if (conn.type) return conn.type === 'cellular';
  // Fallback über effectiveType liefert keine sichere Mobilfunk-Aussage („3g"
  // meldet auch ein lahmes WLAN) — konservativ als „nicht Mobilfunk" behandeln.
  return false;
}

/**
 * Ruft `cb`, wenn das Gerät die Netz-Art wechselt (WLAN ↔ Mobilfunk). Gibt eine
 * Abmelde-Funktion zurück. Ohne API meldet sich nie jemand — dann bleibt es beim
 * Ausgangs-Zustand, was zur „im Zweifel nicht bremsen"-Regel passt.
 */
export function subscribeNetworkType(cb: () => void): () => void {
  const conn = getConnection();
  if (!conn?.addEventListener) return () => { /* keine API — nichts abzumelden */ };
  conn.addEventListener('change', cb);
  return () => conn.removeEventListener?.('change', cb);
}
