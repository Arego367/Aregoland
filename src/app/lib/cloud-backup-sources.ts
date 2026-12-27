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
import { chatMediaBinarySource, migrateInlineChatMedia, sweepOrphanedChatMedia } from '@/app/lib/chat-media';
import { kreisBinarySource } from '@/app/lib/moment-archive';
import { migrateInlineMomentMedia, sweepOrphanedMomentMedia, drainMomentOverflow } from '@/app/lib/moments';
import { whenCards } from '@/app/lib/core/app-core';
import { sweepOrphanedAttachments } from '@/app/lib/group-attachments';
import { heldPhotos } from '@/app/lib/share-consent';
import { loadGroupMembers, loadGroupMeta } from '@/app/lib/menschen-group-members';
import { loadTasks } from '@/app/lib/tasks';
import { getRoomTask, parseRoomTaskPhotoContainer } from '@/app/lib/room-tasks';
import { sweepStaleIncoming } from '@/app/lib/file-chunk-store';
import { purgeExpiredPendingDecrypt } from '@/app/lib/space-chats';
import { collectWantedFileTransfers } from '@/app/lib/space-chat-files';
import { reduceMirrorMedia, reduceColdestUnderPressure, noticeIfDeviceStorageTight } from '@/app/lib/media-mirror-reduce';
import { CLOUD_BACKUP_NOT_RUN_EVENT } from '@/app/lib/cloud-backup-scheduler';
import { tendMomentKeep } from '@/app/lib/moment-keep';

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
  //
  // Danach — nicht daneben — die Medien wegräumen, auf die keine Nachricht mehr
  // zeigt: der Umzug legt reihenweise Bytes ab, deren Nachricht erst am Ende
  // eines Raums geschrieben wird. Gleichzeitig sähe das Aufräumen genau die als
  // verwaist. Der Sicherungs-Motor braucht auf keines von beidem zu warten: er
  // liest den Medien-Speicher, wie er ihn vorfindet.
  void migrateInlineChatMedia()
    .then(() => sweepOrphanedChatMedia())
    .catch(() => { /* nicht aufräumen ist immer die sichere Seite */ });
  // Momente-Medien (1461, `11 Circle Module.md` 11.37): Foto und Kurzvideo eines Kreis-Moments. Sie hingen
  // vorher als Text IM Moment und reisten damit über den localStorage-Schlüssel
  // `aregoland_moments` in derselben Kategorie `kreis` mit — ohne diese Quelle
  // wäre der Umzug in den Medien-Speicher ein stiller Verlust der Sicherung.
  //
  // Dazu seit 1493 der KALTE Bestand des Feeds: was aus dem 200er-Deckel fällt,
  // liegt im Archiv statt im Nichts — und muss an derselben Kategorie hängen,
  // sonst wäre „in die eigene Wolke gesichert" wieder nur für die neuesten 200
  // wahr. Zusammengeführt in `moment-archive.ts` (`kreisBinarySource`); hier
  // bleibt wie bei allen anderen nur die Anmeldung stehen.
  registerBackupBinarySource('kreis', kreisBinarySource());
  // Und derselbe Zweischritt wie beim Chat: erst den Bestand einsammeln, DANN
  // aufräumen. Nebeneinander sähe das Aufräumen die frisch abgelegten Bytes als
  // verwaist, weil ihr Moment erst am Ende des Umzugs geschrieben wird.
  //
  // Der Umzug ist der Fall, für den das Gerät typischerweise randvoll ist: 19
  // Momente mit Foto genügten, damit die App gar nichts mehr ablegen konnte.
  // Genau darum läuft er hier im Hintergrund und blockiert nichts.
  //
  // Und DANN erst der Umzug in den kalten Bestand (1493), nie davor: ein Moment,
  // der seine Bytes noch am Eintrag trägt, wird vom Umzug übersprungen — liefe er
  // zuerst, bliebe der Alt-Bestand für immer über dem Deckel warm liegen. Der
  // Aufräum-Lauf kommt zuletzt, weil er den kalten Bestand mitlesen muss, um ihm
  // seine Bilder nicht wegzunehmen.
  // 4000b: the feed is card 11's in the core's cards module — the run waits for it.
  void whenCards()
    .then(() => migrateInlineMomentMedia())
    .then(() => drainMomentOverflow())
    .then(() => sweepOrphanedMomentMedia())
    .catch(() => { /* nicht aufräumen ist immer die sichere Seite */ });
  // 829: Im selben Aufräum-Moment auch die abgelaufenen Einträge des Haus-Chat-
  // Warte-Puffers wegräumen (Key kam nach Tagen nicht → Müll). Getrennt vom
  // Medien-Lauf, weil rein synchron und ohne Bezug zum Medien-Speicher.
  try { purgeExpiredPendingDecrypt(); } catch { /* Puffer nicht säubern ist die sichere Seite */ }
  // 2950d: Kreis-/Aufgaben-Anhänge, deren Container es hier nicht mehr gibt
  // (`group-attachments.ts`, Waisen-Lauf mit Frist). Ein Anhang einer Gruppe,
  // in der ich bin, bleibt immer liegen.
  let taskIds: Set<string> | null = null;
  void sweepOrphanedAttachments((id, scope) => {
    if (scope === 'task') {
      // 4894: a house task's photos live as long as the task is here.
      const room = parseRoomTaskPhotoContainer(id);
      if (room) return !!getRoomTask(room.spaceId, room.taskId);
      // 7128: a task that waits for „Annehmen" keeps its photos too.
      return (taskIds ??= new Set([...loadTasks().map((t) => t.id), ...heldPhotos().map((p) => p.task)])).has(id);
    }
    return loadGroupMeta(id) !== null || loadGroupMembers(id).length > 0;
  }).catch(() => { /* nicht aufräumen ist die sichere Seite */ });
  // 879: Ebenso die Stücke abgebrochener Datei-Übertragungen, die niemand mehr
  // fortsetzt. Ohne das bliebe der Anfang einer abgebrochenen Riesen-Datei für
  // immer auf der Platte liegen.
  //
  // 870n: Die Frist ALLEIN kann „aufgegeben" nicht von „gerade pausiert"
  // unterscheiden — sie rückt nur vor, wenn ein Teil abgelegt wird, also altert
  // eine Datei, die seit Tagen auf Netz wartet, genau wie eine, die niemand mehr
  // will. Wer 900 GB geladen hat und eine Woche offline ist, verlöre sie. Der
  // Haus-Chat sagt darum, was er noch will (Nachricht im Verlauf, Bytes fehlen);
  // die Frist gilt nur noch für den Rest. Der Direkt-Chat meldet nichts an: dort
  // schiebt der Absender, ein liegengebliebener Anfang ist ohne ihn wertlos.
  void sweepStaleIncoming(Date.now(), collectWantedFileTransfers())
    .catch(() => { /* nicht aufräumen ist die sichere Seite */ });

  // Behalten je Gerät (851, Stufe 2): Nach jedem Sicherungs-Lauf ein „nur
  // Vorschau"-Gerät die frisch gesicherten großen Chat-/Tagebuch-Fotos aufs
  // Spiegelbild reduzieren lassen. Hier verdrahtet (nicht im Motor/Scheduler),
  // weil dieses Modul ohnehin Chat + Tagebuch kennt — Motor und Scheduler bleiben
  // blind. `reduceMirrorMedia` prüft den Modus selbst und reduziert nur, wo das
  // eigene Cloud-Exemplar sicher liegt.
  if (typeof window !== 'undefined') {
    window.addEventListener('aregoland-cloud-backup-completed', () => {
      // Erst die Vorschau-Geräte (alles Sichere reduzieren), dann die Limit-Kopplung
      // (851s): auf JEDEM Gerät die kältesten großen Medien, wenn der Platz knapp
      // wird. Sequenziell, damit beide nicht gleichzeitig dasselbe Cloud-Listing ziehen.
      void (async () => {
        await reduceMirrorMedia();
        await reduceColdestUnderPressure();
        // 1490bq: „Momente aufbewahren" — right after a run the own cloud copies
        // are freshest. Runs an announced round on its day, announces the next.
        await tendMomentKeep();
        // 940: Zum Schluss der Hinweis — beide Reduktionen sind durch, der Wolke-
        // Cache ist ggf. geräumt. Ist es DANN noch eng und fehlt die Erlaubnis,
        // sagt die App Bescheid, statt still nichts zu tun. Deckt den Fall ohne
        // gesetztes Limit ab, in dem `reduceColdestUnderPressure` gar nicht erst
        // rechnet; der Limit-Fall meldet sich dort selbst (Drossel fängt Doppel ab).
        await noticeIfDeviceStorageTight();
      })();
    });
    // 2941h: Lief kein Sicherungs-Lauf (Abgleich aus, Mobilfunk-Pause), fällt
    // das Reduzieren aus — es braucht die eigene Cloud —, der Hinweis aber nicht.
    window.addEventListener(CLOUD_BACKUP_NOT_RUN_EVENT, (ev) => {
      const cloudOff = (ev as CustomEvent<{ cloudOff?: boolean }>).detail?.cloudOff === true;
      void noticeIfDeviceStorageTight({ cloudOff });
    });
  }
}
