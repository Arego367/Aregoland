/**
 * Behalten je Gerät — Spiegelbild-Reduktion für Chat & Tagebuch (Aufgabe 851,
 * Stufe 2, Cloud-Variante 851ag).
 *
 * Auf einem „nur Vorschau"-Gerät (Wolke-Modus `mirror`) sollen große Chat-/
 * Tagebuch-Fotos nicht als Vollbild liegen bleiben, sondern nur als kleines
 * Spiegelbild — das Volloriginal wird bei Bedarf aus der eigenen Cloud geholt
 * („Original laden"). Diese Reduktion passiert NICHT auf dem heißen Empfangs-Pfad,
 * sondern hier, NACH einem Sicherungs-Lauf: erst dann steht das eigene Cloud-
 * Exemplar nachweislich, und nur dann darf lokal reduziert werden.
 *
 * EISERNE REGEL „nie das einzige Exemplar wegwerfen" (851ag): reduziert wird ein
 * Medium ausschließlich, wenn eine Fassung DIESES Geräts in der eigenen Cloud
 * liegt ({@link listOwnBinaryItemIdsInCloud}). Die eigene Cloud-Fassung ist der
 * sicherste Behalten-Ort — kein anderes Gerät kann sie unter uns wegräumen
 * (jedes Gerät räumt nur seine eigenen Objekte). Fehlt sie (Sicherung aus, Cloud
 * nicht erreichbar), bleibt das Vollbild liegen.
 *
 * Kein Aregoland-Server im Pfad; alles P2P/eigene Cloud (`chatMediaBinarySource`/
 * `diaryBinarySource`). Angestoßen aus `cloud-backup-sources.ts` beim Ereignis
 * „Sicherungs-Lauf fertig".
 */

import { loadIdentity, listLinkedDevices, resolveCloudDeviceMode } from "@/app/auth/identity";
import { listOwnBinaryItemIdsInCloud } from "@/app/lib/cloud-backup-engine";
import {
  listChatMediaMeta,
  reduceChatMediaToPreview,
  type ChatMediaOrigin,
} from "@/app/lib/chat-media";
import { listDiaryMediaMeta, reduceDiaryMediaToPreview } from "@/app/lib/diary-media";

/** Reduziert die Chat-Medien EINER Herkunft. Gibt zurück, wie viele reduziert wurden. */
async function reduceMirrorChat(origin: ChatMediaOrigin): Promise<number> {
  const category = origin === "direct" ? "chatMedia" : "spaceChatMedia";
  const ownInCloud = await listOwnBinaryItemIdsInCloud(category);
  if (ownInCloud.size === 0) return 0;
  let reduced = 0;
  for (const meta of await listChatMediaMeta(origin)) {
    // Nur Foto/Video sind vorschaubar (Sprachnachricht/Datei nicht) — die Art
    // steht im Index, also ohne die Bytes zu laden. Und nur, wenn das eigene
    // Cloud-Exemplar da ist: erst dann ist Reduzieren sicher.
    if (meta.kind !== "photo") continue;
    if (!ownInCloud.has(meta.id)) continue;
    if (await reduceChatMediaToPreview(meta.id)) reduced++;
  }
  return reduced;
}

/** Reduziert die Tagebuch-Fotos. Gibt zurück, wie viele reduziert wurden. */
async function reduceMirrorDiary(): Promise<number> {
  const ownInCloud = await listOwnBinaryItemIdsInCloud("diary");
  if (ownInCloud.size === 0) return 0;
  let reduced = 0;
  // Die Tagebuch-Liste trägt keine Art im Index — `reduceDiaryMediaToPreview`
  // filtert selbst (Sprachnotiz/zu klein bleibt liegen). Nur die mit eigenem
  // Cloud-Exemplar kommen überhaupt in Frage.
  for (const meta of await listDiaryMediaMeta()) {
    if (!ownInCloud.has(meta.id)) continue;
    if (await reduceDiaryMediaToPreview(meta.id)) reduced++;
  }
  return reduced;
}

/**
 * Ist dieses Gerät NACHWEISLICH ein „nur Vorschau"-Gerät? Bewusst konservativer
 * als `getOwnCloudDeviceMode` (das bei nicht erreichbarer Geräte-Registry auf
 * `mirror` zurückfällt): kann die Geräte-Liste nicht geladen werden oder steht das
 * eigene Gerät nicht darin, wird NICHT reduziert. Sonst könnte ein Speicher-/
 * Hauptgerät ausgerechnet dann, wenn der Aregoland-Server kurz weg ist (die eigene
 * Cloud aber erreichbar), seine lokalen Originale abwerfen. Im Zweifel behalten.
 */
async function isConfirmedMirrorDevice(): Promise<boolean> {
  const identity = loadIdentity();
  if (!identity) return false;
  let devices;
  try {
    devices = await listLinkedDevices();
  } catch {
    return false;
  }
  const own = devices.find((d) => d.deviceId === identity.deviceId);
  if (!own) return false; // Liste leer / eigenes Gerät nicht gefunden → nicht reduzieren
  return resolveCloudDeviceMode(own) === "mirror";
}

/**
 * Führt die Reduktion für alle Chat-/Tagebuch-Bereiche aus — aber nur auf einem
 * NACHWEISLICHEN „nur Vorschau"-Gerät. Best effort: scheitert etwas (Cloud kurz
 * weg, Datenbank-Zicke), bleibt das Vollbild liegen und der nächste Lauf versucht
 * es erneut. Nichts wird je gelöscht, dessen Original nicht sicher in der Cloud liegt.
 */
export async function reduceMirrorMedia(): Promise<void> {
  try {
    if (!(await isConfirmedMirrorDevice())) return;
    await reduceMirrorChat("direct");
    await reduceMirrorChat("space");
    await reduceMirrorDiary();
  } catch {
    /* Reduzieren ist eine Aufräum-Kür — nie auf Kosten eines Originals. */
  }
}
