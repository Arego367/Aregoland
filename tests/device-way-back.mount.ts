/**
 * Test-Helfer zu `device-way-back.spec.ts` (Aufgabe 2098, Support #133). Liegt
 * wie die anderen `*.mount.ts` unter tests/, wird vom Vite-Dev-Server
 * ausgeliefert und transformiert — so lösen sich die nackten Import-Namen
 * (`@/…`) wie im echten App-Code auf. Nur der Dev-Server lädt das; in den
 * Produktions-Build geht es nicht ein.
 *
 * Er reicht GENAU die Prüfung durch, die der Einfüge-Weg der Karte „Gerät
 * verbinden" selbst fährt (`AddDeviceByQrCard.submitPastedCode` →
 * `parseDeviceAddQrPayload`). Der Test misst damit nicht „irgendein Text steht
 * da", sondern „dieser Text kommt durch die Tür, durch die er muss" — ein
 * nachgebauter Parser im Test würde genau das nicht messen.
 */
import { parseDeviceAddQrPayload } from '@/app/lib/device-pairing';

/**
 * Die Geräte-ID, auf die der Code sich selbst zertifiziert — oder `null`, wenn
 * der Einfüge-Weg ihn ablehnt. Genau dieser Rückgabewert entscheidet dort
 * zwischen Zustellen und „Das ist kein gültiger Geräte-Code".
 */
export async function geraeteIdAusCode(code: string): Promise<string | null> {
  const ziel = await parseDeviceAddQrPayload(code);
  return ziel ? ziel.deviceId : null;
}
