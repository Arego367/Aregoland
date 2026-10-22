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
// Speicherpfad — werden im Default-Branch geschluckt. 3510cn: the members' 1:1
// Olm messages TO this node (`node_olm`) are opened by node-olm.js.

const IGNORED_TYPES = new Set([
  // Presence — a node has no presence of its own (its 1:1 Olm line: `node_olm`, 3510cn).
  'presence_subscribe',
  'presence_update',
  'update_presence',
  // Auth-/Sitzungs-Acks an Nicht-Knoten — uns nicht relevant.
  'auth_ok',
  'auth_error',
  'authenticated',
  'pay_update',
]);

import { issueLiveKitToken } from './livekit-token.js';
import { removeParticipant, muteParticipantTrack } from './livekit-room.js';
import { verifyAdmission, SPACE_ADMISSION_KEYS } from './admission.js';
import { createChatCatchup } from './chat-catchup.js';

const CALL_ROSTER_KIND = 'call';

function readCallRoster(store, spaceId) {
  const row = store.getRoomState(spaceId, CALL_ROSTER_KIND);
  if (!row) return null;
  try { return JSON.parse(row.payload); } catch { return null; }
}

function writeCallRoster(store, spaceId, roster) {
  store.upsertRoomState(spaceId, CALL_ROSTER_KIND, roster);
}

export function createHandlers({ store, storage, log, livekit = null, wishes = null, publicPage = null, spaceId: ownSpaceId = null, admissionKeys = SPACE_ADMISSION_KEYS, nodeOlm = null, olmKinds = {}, nodeMls = null, houseLists = null, posts = null }) {
  const catchup = createChatCatchup({ posts, log });
  return {
    /**
     * Eingehende Server-WS-Nachricht dispatchen. Liefert true wenn ein
     * Handler die Nachricht verarbeitet hat, false wenn ignoriert.
     *
     * `send(obj)` reicht eine Antwort zurück über die Knoten-WS an den Server
     * (der sie an den anfragenden Client relayt). Optional — Tests rufen
     * `dispatch(msg)` ohne send.
     */
    async dispatch(msg, send = null) {
      // 3510cq: the copy of a frame of the house's `space-mls:` room — a
      // commit or application message of the house's MLS group (no `type`,
      // the app sends it bare; the server names the room). Only this house's.
      if (msg?.algo === 'mls-rfc9420-v1' && typeof msg.room === 'string' && msg.room.startsWith('space-mls:')) {
        if (nodeMls && msg.room === `space-mls:${ownSpaceId}`) await nodeMls.handleBroadcast(msg);
        return true;
      }
      const type = String(msg.type ?? '');
      if (!type) return false;

      // Knoten-Auth-Antworten landen separat im WS-Client; hier nichts tun.
      if (type === 'node_auth_ok' || type === 'node_auth_error') return false;

      // 3510db: the server's answer to the house lists the node published.
      if (type === 'node_channel_acl_result') {
        houseLists?.onResult(msg);
        return true;
      }

      // 2702x: a sealed Wünsche packet for this node — never into the log.
      if (type === 'node_wishes') {
        if (wishes) await wishes.handleFrame(msg);
        return true;
      }

      // 3510cn: a member's 1:1 Olm message to this node (the server proved the
      // sender and that it belongs to the house). Opened here, its content goes
      // to the handler of its `kind` — never into the log, sealed or open.
      if (type === 'node_olm') {
        if (!nodeOlm) return true;
        const sender = String(msg.sender_device_id ?? '');
        const m = msg.olm_message;
        if (!sender || !m || typeof m.body !== 'string' || (m.type !== 0 && m.type !== 1)) return true;
        let inner;
        try {
          const plain = await nodeOlm.decrypt({
            sender, type: m.type, body: new Uint8Array(Buffer.from(m.body, 'base64')),
            senderPublicKeyJwk: msg.sender_public_key_jwk ?? null, senderBundle: msg.sender_bundle ?? null,
          });
          inner = JSON.parse(new TextDecoder().decode(plain));
        } catch (err) {
          log(`[olm] Nachricht von ${sender.slice(0, 8)}… nicht geöffnet: ${err.name === 'Error' ? err.message : err.name}`);
          return true;
        }
        const kind = String(inner?.kind ?? '');
        const handle = olmKinds[kind];
        if (typeof handle === 'function') await handle({ sender, spaceId: String(msg.space_id ?? ''), message: inner, send });
        else log(`[olm] unbekannte Art „${kind.slice(0, 40)}“ von ${sender.slice(0, 8)}… — verworfen`);
        return true;
      }

      // 3400t: the founder's sealed public page — never into the log.
      if (type === 'node_site') {
        if (publicPage) await publicPage.handleFrame(msg);
        return true;
      }

      // 3510k: the house's channel posts — kept sealed per channel, handed
      // back when a member's line asks what it misses (chat-catchup.js).
      // 3510df: in the house's S3 (house-store.js), never on the node's disk —
      // and not into the log either.
      if (catchup.handles(type)) {
        if (type === 'space-chat-digest') await catchup.answer(msg, send);
        else await catchup.keep(msg);
        return true;
      }

      // SFU-Token-Anfrage (Aufgabe 529): Ein Client will ab dem Mesh→SFU-
      // Übergang über die SFU DIESES Knotens joinen. Der Server hat den
      // Anfrager bereits authentifiziert + die Call-ACL geprüft und relayt die
      // Anfrage hierher (mit der verifizierten `identity`/`fromId`). Der Daemon
      // stellt das LiveKit-Zugangs-Token lokal aus (Eigenbau, kein Media über
      // fremde Server) und schickt es per `send` zurück; der Server routet die
      // Antwort per `targetId` an den Anfrager. Ohne konfigurierte SFU
      // (`livekit` null) antwortet der Knoten mit einer Absage.
      if (type === 'space_call_sfu_token_request') {
        const spaceId = String(msg.spaceId ?? msg.space_id ?? msg.room ?? '');
        const identity = String(msg.identity ?? msg.fromId ?? msg.deviceId ?? '');
        const requestId = msg.requestId ?? null;
        const room = `space-call:${spaceId}`;
        if (!send) return true;
        if (!livekit) {
          send({ type: 'space_call_sfu_token', spaceId, targetId: identity, requestId, error: 'sfu_unavailable' });
          return true;
        }
        // Defense-in-Depth: fehlende spaceId/identity nie auf einen Sammel-Room
        // mappen. Der Server muss `identity` verifiziert stempeln (siehe
        // Vorbedingung des Server-Folge-Schritts), aber der Daemon weist
        // strukturell unvollständige Anfragen selbst ab.
        if (!spaceId || !identity) {
          send({ type: 'space_call_sfu_token', spaceId, targetId: identity, requestId, error: 'identity_missing' });
          return true;
        }
        // 3299: no LiveKit token without our admission ticket — signed by the
        // Aregoland server after its ban check, checked here offline against
        // the pinned key (admission.js): this node's house, the stamped
        // identity, not run out. A banned person who knows the node's address
        // gets nothing; the app falls back to the mesh.
        if (!(await verifyAdmission(msg.admission, { spaceId: ownSpaceId ?? spaceId, deviceId: identity, keys: admissionKeys }))
          || (ownSpaceId && spaceId !== ownSpaceId)) {
          send({ type: 'space_call_sfu_token', spaceId, targetId: identity, requestId, error: 'admission_required' });
          log(`[handlers] SFU-Token abgelehnt: keine gültige Eintrittskarte für ${identity} @ ${spaceId}`);
          return true;
        }
        try {
          const token = issueLiveKitToken({
            apiKey: livekit.apiKey,
            apiSecret: livekit.apiSecret,
            identity,
            room,
            ttlSeconds: livekit.tokenTtlSeconds,
          });
          send({
            type: 'space_call_sfu_token',
            spaceId,
            targetId: identity,
            requestId,
            url: livekit.url,
            room,
            token,
          });
          log(`[handlers] SFU-Token ausgestellt für ${identity} @ ${room}`);
        } catch (err) {
          log(`[handlers] SFU-Token-Fehler: ${err.message}`);
          send({ type: 'space_call_sfu_token', spaceId, targetId: identity, requestId, error: 'token_failed' });
        }
        return true;
      }

      // SFU-Moderation: server-seitiger Kick/Mute (Aufgabe 529g). Im SFU-Modus
      // läuft das Media über DIESEN Knoten-Container — ein vom Moderator
      // gekickter, aber manipulierter Client könnte sonst mit gültigem Token im
      // LiveKit-Room verbleiben und weiter publizieren. Der Server hat das
      // Moderator-Recht (`moderateCalls`) bereits geprüft und relayt eine
      // gestempelte Anweisung hierher; der Daemon wirft den Teilnehmer hart aus
      // dem Room (RemoveParticipant) bzw. mutet seinen Track (Eigenbau-Twirp,
      // livekit-room.js — kein livekit-server-sdk). Ohne konfigurierte SFU
      // (`livekit` null) oder unvollständige Anweisung: stiller No-Op.
      if (type === 'space_call_sfu_kick' || type === 'space_call_sfu_mute') {
        const spaceId = String(msg.spaceId ?? msg.space_id ?? '');
        const identity = String(msg.identity ?? msg.targetId ?? '');
        if (!livekit || !spaceId || !identity) return true;
        const room = `space-call:${spaceId}`;
        try {
          if (type === 'space_call_sfu_kick') {
            await removeParticipant({
              apiUrl: livekit.apiUrl,
              apiKey: livekit.apiKey,
              apiSecret: livekit.apiSecret,
              room,
              identity,
            });
            log(`[handlers] SFU-Kick: ${identity} aus ${room} entfernt`);
          } else {
            const track = msg.track === 'video' ? 'video' : 'audio';
            const r = await muteParticipantTrack({
              apiUrl: livekit.apiUrl,
              apiKey: livekit.apiKey,
              apiSecret: livekit.apiSecret,
              room,
              identity,
              track,
            });
            log(`[handlers] SFU-Mute: ${identity} ${track} @ ${room} → ${r.muted ? r.trackSid : r.reason}`);
          }
        } catch (err) {
          log(`[handlers] SFU-${type === 'space_call_sfu_kick' ? 'Kick' : 'Mute'}-Fehler: ${err.message}`);
        }
        return true;
      }

      if (IGNORED_TYPES.has(type)) {
        return false;
      }

      // 3510co: a member's channel key reaches the node only over its own
      // Olm line (`node_olm`, kind `sender_key` → node-sender-keys.js), sealed
      // in `sender_keys`. A share envelope for a member device is no business
      // of the node: not kept (it could not open it, and it must not overwrite
      // a key it holds) and not logged.
      if (type === 'space_sender_key_share' || type === 'sender_key_share') {
        return true;
      }

      // 3510cq: the old MLS frame names (1215) carried raw group blobs nobody
      // sends; the node's MLS runs through node-mls.js (Welcome over its Olm
      // line, commits from `space-mls:` above). Not kept, not logged.
      if (type === 'mls_welcome' || type === 'mls_commit' || type === 'mls_application') {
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
        store.appendMessage({ room: spaceId, sender: msg.fromId ?? msg.deviceId ?? null, type, payload: msg });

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
          const deviceId = msg.deviceId == null ? null : String(msg.deviceId);
          if (deviceId) {
            const roster = readCallRoster(store, spaceId) ?? {
              participants: [], moderatorId: null, startTime: null, mode: 'mesh', mutedBy: {},
            };
            if (!roster.participants.includes(deviceId)) roster.participants.push(deviceId);
            roster.mode = msg.mode ?? roster.mode ?? 'mesh';
            roster.updatedAt = new Date().toISOString();
            writeCallRoster(store, spaceId, roster);
          }
        } else if (type === 'space_call_participant_left') {
          const deviceId = msg.deviceId == null ? null : String(msg.deviceId);
          const roster = readCallRoster(store, spaceId);
          if (roster) {
            roster.participants = (roster.participants ?? []).filter((id) => id !== deviceId);
            if (msg.moderatorId !== undefined) roster.moderatorId = msg.moderatorId;
            if (roster.mutedBy && deviceId) delete roster.mutedBy[deviceId];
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
