// Empfangs-Stack. Jedes Handler-Modul beobachtet einen Pakettyp und entscheidet,
// wie der Daemon den Inhalt persistiert. Der Daemon ist Transport-Schicht: er
// hält opake Blobs vor (sender-keys, MLS-state, member/task/calendar-roster,
// attachment-pointer, Call-Roster + Signaling-Frames) und kann sie auf Anfrage
// replayen.
//
// Call-Pfad (Aufgabe 25): Knoten dient als Replay-Puffer für `space_call_*`.
// Frame-Inhalte (Audio/Video) sehen die Knoten nicht — die laufen Mesh-only
// direkt zwischen den Teilnehmern und sind framewise per Sender-Key (Card 6.24)
// verschlüsselt. Knoten halten nur Teilnehmer-Roster (`room_state(kind='call')`)
// und die Signaling-Frames (`space_call_sdp`, `space_call_ice`) im messages-Log
// für Spätzünder-Rekonstruktion bei Server-Restart.
//
// Strikt ignoriert: 1:1-libsignal-Sessions, Presence-Pings, Auth-Acks. Keinen
// Speicherpfad — werden im Default-Branch geschluckt.

const IGNORED_TYPES = new Set([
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

const CALL_ROSTER_KIND = 'call';

function readCallRoster(store, spaceId) {
  const row = store.getRoomState(spaceId, CALL_ROSTER_KIND);
  if (!row) return null;
  try { return JSON.parse(row.payload); } catch { return null; }
}

function writeCallRoster(store, spaceId, roster) {
  store.upsertRoomState(spaceId, CALL_ROSTER_KIND, roster);
}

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

      // Call-Pakete (Aufgabe 25): Knoten als Replay-Puffer für die Hierarchie
      // aus Card 6.73. Roster wird in `room_state(kind='call')` aggregiert,
      // alle Frames zusätzlich roh im messages-Log abgelegt (Audit + Sender-
      // Reihenfolge). Inhalt (Bild/Ton) sieht der Knoten nicht — die laufen
      // Mesh-only Peer↔Peer ausserhalb des Knoten-Pfades.
      if (type.startsWith('space_call_')) {
        const spaceId = String(msg.spaceId ?? msg.space_id ?? msg.room ?? 'unknown');
        store.appendMessage({ room: spaceId, sender: msg.fromId ?? msg.aregolandId ?? null, type, payload: msg });

        if (type === 'space_call_joined') {
          const participants = Array.isArray(msg.participants) ? msg.participants.map(String) : [];
          writeCallRoster(store, spaceId, {
            participants,
            moderatorId: msg.moderatorId ?? null,
            startTime: msg.startTime ?? null,
            mode: msg.mode ?? 'mesh',
            mutedBy: {},
            updatedAt: new Date().toISOString(),
          });
        } else if (type === 'space_call_participant_joined') {
          const aregolandId = msg.aregolandId == null ? null : String(msg.aregolandId);
          if (aregolandId) {
            const roster = readCallRoster(store, spaceId) ?? {
              participants: [], moderatorId: null, startTime: null, mode: 'mesh', mutedBy: {},
            };
            if (!roster.participants.includes(aregolandId)) roster.participants.push(aregolandId);
            roster.mode = msg.mode ?? roster.mode ?? 'mesh';
            roster.updatedAt = new Date().toISOString();
            writeCallRoster(store, spaceId, roster);
          }
        } else if (type === 'space_call_participant_left') {
          const aregolandId = msg.aregolandId == null ? null : String(msg.aregolandId);
          const roster = readCallRoster(store, spaceId);
          if (roster) {
            roster.participants = (roster.participants ?? []).filter((id) => id !== aregolandId);
            if (msg.moderatorId !== undefined) roster.moderatorId = msg.moderatorId;
            if (roster.mutedBy && aregolandId) delete roster.mutedBy[aregolandId];
            roster.updatedAt = new Date().toISOString();
            if (roster.participants.length === 0) {
              // Call ist beendet — Roster löschen, messages-Log behält die Spur.
              store.deleteRoomState(spaceId, CALL_ROSTER_KIND);
            } else {
              writeCallRoster(store, spaceId, roster);
            }
          }
        } else if (type === 'space_call_muted_by_moderator') {
          const targetId = msg.targetId == null ? null : String(msg.targetId);
          if (targetId) {
            const roster = readCallRoster(store, spaceId);
            if (roster) {
              roster.mutedBy = roster.mutedBy ?? {};
              roster.mutedBy[targetId] = msg.track ?? 'audio';
              roster.updatedAt = new Date().toISOString();
              writeCallRoster(store, spaceId, roster);
            }
          }
        }
        // `space_call_sdp`/`space_call_ice`/`space_call_kicked` ändern den
        // Roster nicht direkt — `kicked` wird vom nachfolgenden
        // `participant_left`-Broadcast erledigt, SDP/ICE sind Pair-Handshake-
        // Frames. Alle drei stehen im messages-Log oben.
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
