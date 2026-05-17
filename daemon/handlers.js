// Empfangs-Stack. Jedes Handler-Modul beobachtet einen Pakettyp und entscheidet,
// wie der Daemon den Inhalt persistiert. Aktuell ist der Daemon Transport-
// Schicht: er hält opake Blobs vor (sender-keys, MLS-state, member/task/
// calendar-roster, attachment-pointer) und kann sie auf Anfrage replayen.
// Sub d ergänzt das Routing am Server, das den Knoten überhaupt mit den
// passenden Paketen versorgt — bis dahin laufen die Handler aber bereits
// hier, sodass kein Pakettyp verloren geht, sobald die Verkabelung steht.
//
// Strikt ignoriert: Audio/Video-, 1:1-libsignal-, Anruf-Pfade. Card 6.73
// macht Knoten zu reinen Raum-Verteilern; private Streams haben hier keinen
// Speicherpfad und werden im Default-Branch unten geschluckt.

const IGNORED_TYPES = new Set([
  // Anrufe / Audio / Video — strukturell kein Pfad (Card 6.73).
  'space_call_sdp',
  'space_call_ice',
  'space_call_join',
  'space_call_leave',
  'space_call_mute_remote',
  'space_call_kick',
  'space_call_sfu_switch',
  'space_call_joined',
  'space_call_participant_joined',
  'space_call_participant_left',
  'space_call_error',
  // 1:1-Inbox/-Presence — Knoten haben keine privaten Sessions.
  'presence_subscribe',
  'presence_update',
  'update_presence',
  // Auth-/Sitzungs-Acks an Nicht-Knoten — uns nicht relevant.
  'auth_ok',
  'auth_error',
  'authenticated',
  'pay_update',
]);

export function createHandlers({ store, storage, log }) {
  return {
    /**
     * Eingehende Server-WS-Nachricht dispatchen. Liefert true wenn ein
     * Handler die Nachricht verarbeitet hat, false wenn ignoriert.
     */
    async dispatch(msg) {
      const type = String(msg.type ?? '');
      if (!type) return false;

      // Knoten-Auth-Antworten landen separat im WS-Client; hier nichts tun.
      if (type === 'node_auth_ok' || type === 'node_auth_error') return false;

      if (IGNORED_TYPES.has(type)) {
        return false;
      }

      // Sender-Key-Verteilung — wir kennen das aus 1175c/space-sender-key-share.
      // Form ist roomlos und auf Empfänger-ID bezogen; ein Knoten empfängt
      // Sender-Keys nur, wenn Sub d ihn als Empfänger der Verteilung wählt.
      // Wir speichern roh, damit Replay funktioniert.
      if (type === 'space_sender_key_share' || type === 'sender_key_share') {
        const room = msg.room ?? msg.space_id ?? 'unknown';
        store.upsertSenderKey(
          room,
          msg.sender ?? msg.sender_id ?? 'unknown',
          msg.channel_id ?? msg.channelId ?? 'default',
          msg.payload ?? msg
        );
        store.appendMessage({ room, sender: msg.sender ?? msg.sender_id, type, payload: msg });
        return true;
      }

      // MLS-Pfade (Aufgabe 1215/1216) — welcome, commit, application messages.
      if (type === 'mls_welcome' || type === 'mls_commit' || type === 'mls_application') {
        const room = msg.room ?? msg.space_id ?? 'unknown';
        if (msg.group_state || msg.group_blob) {
          store.upsertMlsGroupState(room, msg.epoch ?? null, msg.group_state ?? msg.group_blob);
        }
        store.appendMessage({ room, sender: msg.sender, type, payload: msg });
        return true;
      }

      // Mitglieder-/Aufgaben-/Termine-Sync — Sub d wird die genauen Typen
      // festlegen, hier nehmen wir gängige Naming-Konventionen vorweg.
      if (type === 'space_member_roster' || type === 'space_member_update') {
        const room = msg.room ?? msg.space_id ?? 'unknown';
        store.upsertRoomState(room, 'members', msg.payload ?? msg);
        store.appendMessage({ room, sender: msg.sender, type, payload: msg });
        return true;
      }
      if (type === 'room_tasks_sync' || type === 'tasks_update') {
        const room = msg.room ?? msg.space_id ?? 'unknown';
        store.upsertRoomState(room, 'tasks', msg.payload ?? msg);
        store.appendMessage({ room, sender: msg.sender, type, payload: msg });
        return true;
      }
      if (type === 'calendar_sync' || type === 'calendar_update') {
        const room = msg.room ?? msg.space_id ?? 'unknown';
        store.upsertRoomState(room, 'calendar', msg.payload ?? msg);
        store.appendMessage({ room, sender: msg.sender, type, payload: msg });
        return true;
      }

      // Anhang-Benachrichtigungen: der Daemon zieht das Objekt aus dem Quellen-
      // Storage (Hetzner-S3 als Default) und re-hostet es ggf. lokal. Bei
      // konfiguriertem Storage prüfen wir Erreichbarkeit, ohne den Inhalt zu
      // entschlüsseln (Datei ist clientseitig verschlüsselt).
      if (type === 'attachment_added' || type === 'attachment_announce') {
        const room = msg.room ?? msg.space_id ?? 'unknown';
        const key = msg.key ?? msg.attachment_key;
        if (key) {
          store.upsertAttachment({
            key,
            room,
            contentType: msg.content_type ?? msg.contentType ?? null,
            sizeBytes: msg.size_bytes ?? msg.sizeBytes ?? null,
          });
          if (storage && msg.fetch_on_receive) {
            try {
              const url = await storage.getFileUrl(key);
              log(`[handlers] Anhang ${key} präsigniert für Replay (${url.slice(0, 80)}…)`);
            } catch (err) {
              log(`[handlers] Storage-Lookup für ${key} fehlgeschlagen: ${err.message}`);
            }
          }
        }
        store.appendMessage({ room, sender: msg.sender, type, payload: msg });
        return true;
      }

      // Default-Pfad: alles, was noch keinen spezifischen Handler hat, wird
      // im Replikations-Log abgelegt — Sub d sieht beim Hochziehen dort, was
      // ankommt, und kann darauf basierend konkrete Handler nachziehen.
      const room = msg.room ?? msg.space_id ?? 'global';
      store.appendMessage({ room, sender: msg.sender, type, payload: msg });
      return true;
    },
  };
}
