/**
 * Aregoland — „Auch im Mobilfunk hochladen" (Aufgabe 939, Card 10.23).
 *
 * EIN Schalter, Standard AUS. Solange er aus ist und das Gerät ERKANNT im
 * Mobilfunknetz hängt, wartet alles, was die App VON SELBST hochlädt, aufs
 * WLAN — statt das Datenvolumen des Nutzers aufzubrauchen:
 *   - der Wolke-Sicherungs-Lauf (`cloud-backup-scheduler.ts` / `cloud-backup-engine.ts`)
 *   - das Foto-Backup neuer Aufnahmen (`photo-backup-manager.ts`)
 *
 * WAS DER SCHALTER NICHT BREMST: alles, was der Nutzer GERADE BEWUSST anstößt —
 * eine Datei im Chat senden, eine Datei in die Wolke laden, „Jetzt sichern",
 * ein Anruf. Eine bewusste Handlung darf nicht stumm hängen bleiben; das
 * versteht niemand. Der Schalter gilt nur für das Selbsttätige.
 *
 * WARTEN IST KEIN FEHLSCHLAG: wer hier bremst, meldet das Element nicht als
 * gescheitert. Es ist nicht kaputt, es ist noch nicht dran — sonst stünde
 * dauerhaft eine Warnung, obwohl alles in Ordnung ist.
 *
 * Schwester-Schalter mit derselben Erkennung und demselben Standard: „Mobile
 * Daten nutzen" am Netzwerk-Helfer (`space-helper.ts`, Card 2.4.23).
 */

import { isOnCellular, subscribeNetworkType } from '@/app/lib/network-type';
import { writeLocal, localKey } from "@/app/lib/local-store";
import { CoreCard, queryCard } from "@/app/lib/core/app-core";

/*
 * 4933b: the rules are the core's (card App part `autopolicy`,
 * `core/src/cards/app/auto_policy.rs`, card 0 0.134.8): the switch's stored
 * text and when an automatic upload waits. The network reading, the store
 * and the change events stay here.
 */
function uploadAsk<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { autopolicy: { q, a: JSON.stringify(a) } });
}

const STORAGE_KEY = localKey("aregoland_auto_upload_cellular", {
  stays: "device",
  why: "Hochladen über Mobilfunk hängt am Netz und Datenvolumen dieses Geräts.",
});
const CHANGED_EVENT = 'aregoland-auto-upload-cellular-changed';

/** Darf die App auch im Mobilfunk von selbst hochladen? Standard: nein. */
export function isCellularAutoUploadAllowed(): boolean {
  let raw: string | null = null;
  try { raw = localStorage.getItem(STORAGE_KEY); } catch { raw = null; }
  return uploadAsk<boolean>('uploadAllowed', { raw });
}

export function setCellularAutoUploadAllowed(allowed: boolean): void {
  writeLocal(STORAGE_KEY, uploadAsk<string>('uploadRaw', { allowed: !!allowed }));
  try { window.dispatchEvent(new Event(CHANGED_EVENT)); } catch { /* SSR/Test */ }
}

/**
 * Soll das SELBSTTÄTIGE Hochladen gerade aufs WLAN warten? Nur bei ERKANNTEM
 * Mobilfunk — unbekanntes Netz lädt normal hoch (siehe `network-type.ts`).
 */
export function shouldDeferAutoUpload(): boolean {
  return uploadAsk<boolean>('deferUpload', { cellular: !!isOnCellular(), allowed: isCellularAutoUploadAllowed() });
}

/**
 * Ruft `cb`, wenn sich an der Antwort von {@link shouldDeferAutoUpload} etwas
 * geändert haben kann — Netz-Wechsel ODER Schalter umgelegt. Damit nimmt ein
 * Wartender seine Arbeit wieder auf, sobald das WLAN da ist, statt bis zum
 * nächsten App-Start liegen zu bleiben.
 */
export function subscribeAutoUploadPolicy(cb: () => void): () => void {
  const offNet = subscribeNetworkType(cb);
  if (typeof window === 'undefined') return offNet;
  window.addEventListener(CHANGED_EVENT, cb);
  return () => {
    offNet();
    window.removeEventListener(CHANGED_EVENT, cb);
  };
}
