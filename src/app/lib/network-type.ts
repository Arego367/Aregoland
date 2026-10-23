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
 * Die Antwort, wenn die Browser-Schnittstelle die Netz-Art nicht nennt (Desktop,
 * manche WebViews). Es heißt „der BROWSER verrät es nicht", nicht „das Gerät":
 * dasselbe Gerät kann es über seine Leitung sehr wohl melden, und in der
 * Zustell-Sonde steht das dann eine Zeile darüber (Befund des Prüfers, 1825f).
 */
export const NETWORK_UNKNOWN = 'unbekannt (der Browser verrät es nicht)';

/**
 * Die Netz-Art als lesbares Wort — für die Diagnose, nicht für eine Entscheidung.
 *
 * ANDERS ALS {@link isOnCellular} kennt diese Antwort „unbekannt". Dort ist
 * „im Zweifel kein Mobilfunk" die richtige Vorgabe, weil sie nur entscheidet,
 * ob gebremst wird. In einem Mitschnitt wäre dieselbe Vorgabe eine falsche
 * Aussage: ein Desktop-Browser, der nichts verrät, stünde dort als „WLAN“
 * (**P16**). Darum hier drei Ausgänge statt zwei — und der dritte sagt, warum.
 */
export function networkTypeLabel(): string {
  const conn = getConnection();
  if (conn?.type) return connectionTypeLabel(conn.type);
  // 3630k: the iPhone's WebView has no `navigator.connection`; its shell says it.
  if (nativeNetworkType) return connectionTypeLabel(nativeNetworkType);
  return NETWORK_UNKNOWN;
}

/**
 * 3630k — the network type a native shell reports (the iPhone app, from the
 * system's path monitor: `NetworkPath.swift`). Every iPhone report read
 * „Netz dieses Geräts: unbekannt (der Browser verrät es nicht)" (#123, 22.10.).
 * For the diagnostics label only: {@link isOnCellular} still asks the browser
 * interface alone, so nothing on the iPhone starts braking on mobile data here.
 */
let nativeNetworkType = '';

/** The window event the bridge relays the shell's `networkTypeChanged` to (`detail.type`). */
export const NATIVE_NETWORK_TYPE_EVENT = 'aregolandnative:network-type-changed';

/** Set by the bridge from `shell_info`; "" = not known. */
export function setNativeNetworkType(type: string): void {
  nativeNetworkType = typeof type === 'string' ? type : '';
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener(NATIVE_NETWORK_TYPE_EVENT, (e) => {
    const type = (e as CustomEvent<{ type?: unknown }>).detail?.type;
    setNativeNetworkType(typeof type === 'string' ? type : '');
  });
}

/**
 * Ein Netz-Wort der Plattform auf deutsch — gemeinsam für `navigator.connection`
 * und für die Netz-Angabe, die ein WebRTC-Kandidat selbst trägt.
 */
export function connectionTypeLabel(type: string): string {
  switch (type) {
    case 'wifi': return 'WLAN';
    case 'cellular': return 'Mobilfunk';
    case 'ethernet': return 'Kabel';
    case 'bluetooth': return 'Bluetooth';
    case 'wimax': return 'WiMAX';
    case 'vpn': return 'VPN';
    case 'none': return 'kein Netz';
    default: return `unbekannt (das Gerät sagt „${type}“)`;
  }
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
