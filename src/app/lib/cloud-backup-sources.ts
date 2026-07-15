/**
 * Aregoland — Wer hängt seine großen Sachen an die Sicherung?
 *
 * EINE Stelle, an der alle Module ihre Binär-Quelle beim Sicherungs-Motor
 * anmelden (Fotos, Sprachnotizen, Datei-Inhalte). Der Motor selbst bleibt
 * modul-blind: er kennt nur `BinarySource` und weiß nichts über Tagebücher
 * oder Wolken. Umgekehrt hängt kein Modul den Motor selbst an — hier steht auf
 * einen Blick, was in die eigene Cloud mitgeht.
 *
 * Angemeldet heißt NICHT „wird gesichert": ob eine Kategorie hoch- bzw.
 * heruntergeht, entscheidet allein die Kachel-Zeile des Nutzers im
 * Sicherungs-Umfang (`cloud-backup-scope`).
 *
 * Läuft vor dem Scheduler (`App.tsx`), damit schon der erste Lauf die großen
 * Sachen sieht.
 */

import { registerBackupBinarySource } from '@/app/lib/cloud-backup-engine';
import { diaryBinarySource } from '@/app/lib/diary-media';
import { chatMediaBinarySource, migrateInlineChatMedia } from '@/app/lib/chat-media';

let started = false;

/** Meldet alle Binär-Quellen an. Idempotent. */
export function initCloudBackupSources(): void {
  if (started) return;
  started = true;
  // Tagebuch: Fotos + Sprachnotizen (die Einträge selbst reisen als kleiner
  // localStorage-Wert in derselben Kategorie mit).
  registerBackupBinarySource('diary', diaryBinarySource());
  // Chat-Medien, getrennt nach Kachel: was aus einem 1:1-Chat stammt, hängt an
  // „Menschen"; was aus einem Haus-Chat stammt, an „Haus". Beide liegen im
  // selben Speicher — die Herkunft trennt sie.
  registerBackupBinarySource('chatMedia', chatMediaBinarySource('direct'));
  registerBackupBinarySource('spaceChatMedia', chatMediaBinarySource('space'));
  // Bestands-Nachrichten mit inline liegenden Bytes einsammeln. Läuft im
  // Hintergrund: nichts wartet darauf, und scheitert es, bleiben die
  // Nachrichten unverändert (die Anzeige kommt mit beiden Formen zurecht).
  void migrateInlineChatMedia();
}
