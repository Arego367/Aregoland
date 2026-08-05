/**
 * „Gibt es dieses Konto überhaupt noch?" — die EINE Stelle, an der der Client
 * den Server danach fragt (999).
 *
 * Weg: `GET /whoami/<geräteId>`. Reine Presence-Auflösung: kein neuer
 * Server-Speicher, keine Registry-Änderung. Ist das Konto gelöscht, antwortet
 * der Server HTTP 410 (`account_deleted`) — solange sein Grabstein steht
 * (30 Tage).
 *
 * EINDEUTIG ist nur die 410. Alles andere lässt den Kontakt in Ruhe:
 *  - `200`      → das Konto lebt (auch wenn das Gerät gerade offline ist),
 *  - `404`      → unbekannt. Das heißt NICHT „gelöscht": ein Konto, das länger
 *                 weg ist als der Grabstein hält, liefert genau das. Dann bleibt
 *                 der Kontakt stehen wie ein Offline-Kontakt — so gewollt (999a),
 *  - Netzfehler → gar keine Antwort, also auch keine Aussage (S10).
 *
 * Gefragt wird bewusst NICHT auf Vorrat, sondern nur, wenn es drauf ankommt:
 * beim Zustell-Stau ({@link outbox-stall-check}) und im gedrosselten Rundgang
 * ({@link contact-tombstone-prune}).
 */

/**
 * Fragt den Server nach dem Konto und gibt den HTTP-Status zurück.
 * `null` heißt „keine Antwort bekommen" (Netzfehler) — der Aufrufer darf daraus
 * nichts ableiten und soll seinen Prüf-Merker dann NICHT fortschreiben, sonst
 * verschluckt ein einzelner Netz-Aussetzer das nächste Prüf-Fenster.
 */
export async function fetchAccountStatus(deviceId: string): Promise<number | null> {
  if (!deviceId) return null;
  try {
    const resp = await fetch(`/whoami/${encodeURIComponent(deviceId)}`);
    return resp.status;
  } catch {
    return null;
  }
}

/** Ist das Konto eindeutig gelöscht (HTTP 410)? 200/404/Netzfehler → `false`. */
export async function isDeletedAccount(deviceId: string): Promise<boolean> {
  return (await fetchAccountStatus(deviceId)) === 410;
}
