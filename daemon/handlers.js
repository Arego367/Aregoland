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


/** 6525cp: admission outcomes that log nothing themselves (node-admission.js `receive`). */
const JOIN_SILENT_REASONS = new Set(['bad_request', 'wrong_house', 'not_to_founder', 'issuer_not_admin', 'already_member', 'answering', 'no_line']);

export function createHandlers({ store, storage, log, livekit = null, wishes = null, publicPage = null, spaceId: ownSpaceId = null, admissionKeys = SPACE_ADMISSION_KEYS, nodeOlm = null, olmKinds = {}, nodeMls = null, houseLists = null, posts = null, houseSync = null, admission = null, mlsCommitter = null, callNet = null, houseBans = null, houseBlocks = null, mlsEpoch = null, housePeers = null }) {
  const catchup = createChatCatchup({ posts, spaceId: ownSpaceId, log });
  // 3510ds: the call roster of a live call — in memory only (it matters only
  // while the call runs); before, it lay in `room_state` on the node's disk.
  const callRosters = new Map();
  const readCallRoster = (spaceId) => {
    const r = callRosters.get(spaceId);
    return r ? JSON.parse(JSON.stringify(r)) : null;
  };
  const writeCallRoster = (spaceId, roster) => { callRosters.set(spaceId, roster); };
  // 5657a: a list of ids from a server frame (null: the frame names none).
  const idList = (v) => (Array.isArray(v) ? v.map(String) : null);
  // 5657a: the moderator set and the guests a server frame names, kept as it names them.
  const takeCallSets = (roster, msg) => {
    const mods = idList(msg.moderatorIds);
    if (mods) roster.moderatorIds = mods;
    const guests = idList(msg.guestIds);
    if (guests) roster.guestIds = guests;
  };
  // 6832: one tree per asking device and 5 s (the app's RESYNC_RESPOND_DEBOUNCE_MS).
  const resyncAnswered = new Map(); // device id → when
  const mayAnswerResync = (deviceId) => {
    const at = Date.now();
    for (const [id, t] of resyncAnswered) if (at - t >= 5000) resyncAnswered.delete(id);
    if (typeof deviceId !== 'string' || !deviceId || resyncAnswered.has(deviceId)) return false;
    resyncAnswered.set(deviceId, at);
    return true;
  };
  return {
    /** 6643: a house state came — a chat it names deleted leaves the post store (chat-catchup.js). */
    dropDeletedChats: (state) => catchup.dropDeleted(state),
    /**
     * Eingehende Server-WS-Nachricht dispatchen. Liefert true wenn ein
     * Handler die Nachricht verarbeitet hat, false wenn ignoriert.
     *
     * `send(obj)` reicht eine Antwort zurück über die Knoten-WS an den Server
     * (der sie an den anfragenden Client relayt). Optional — Tests rufen
     * `dispatch(msg)` ohne send.
     */
    async dispatch(msg, send = null, { callGuest = false, origin = 'server' } = {}) {
      // 3510cq: the copy of a frame of the house's `space-mls:` room — a
      // commit or application message of the house's MLS group (no `type`,
      // the app sends it bare; the server names the room). Only this house's.
      if (msg?.algo === 'mls-rfc9420-v1' && typeof msg.room === 'string' && msg.room.startsWith('space-mls:')) {
        if (msg.room === `space-mls:${ownSpaceId}`) mlsEpoch?.learnFrom(msg); // 5530bh
        if (nodeMls && msg.room === `space-mls:${ownSpaceId}`) {
          await nodeMls.handleBroadcast(msg);
          // 6832: a device that missed a commit asks to catch up. The node
          // answers as a member's device does — it commits exactly while no
          // founder device is on, and when that one returns the node may be
          // the only one of the house there.
          if (msg.kind === 'commit') void mlsCommitter?.catchUp({ ask: false }); // one it could not apply: it missed one before
          if (msg.kind === 'resync-tree') await mlsCommitter?.takeResyncTree(msg);
          if (msg.kind === 'resync-request' && mayAnswerResync(msg.senderDeviceId)) {
            const answer = await nodeMls.resyncAnswer(msg);
            if (answer) send?.({ type: 'node_mls_broadcast', space_id: ownSpaceId, message: answer });
          }
        }
        return true;
      }
      const type = String(msg.type ?? '');
      if (!type) return false;

      // Knoten-Auth-Antworten landen separat im WS-Client; hier nichts tun.
      if (type === 'node_auth_ok' || type === 'node_auth_error') return false;

      // 5686a: the house's posting and call blocks, from our server (house-blocks.js).
      if (type === 'node_soft_blocks') {
        houseBlocks?.take(msg);
        return true;
      }

      // 5530dv: the house's other servers, from our server (house-servers.js).
      if (type === 'node_house_peers') {
        housePeers?.take(msg);
        return true;
      }

      // 5530x: the devices the house has banned, from our server (house-bans.js).
      if (type === 'node_house_bans') {
        houseBans?.take(msg);
        return true;
      }

      // 3510dn: a member asked for the house and no founder device is there.
      if (type === 'node_sync_request') {
        if (houseSync) await houseSync.answer(msg);
        return true;
      }

      // 3510gm: a device of the house opening it says its version on the meta line.
      if ((type === 'space-version-probe' || type === 'space-version-sync-request') && ownSpaceId && msg.room === `space-meta:${ownSpaceId}`) {
        if (houseSync) await houseSync.answerProbe(msg);
        return true;
      }

      // 3510db: the server's answer to the house lists the node published.
      // 3510do: a founder's invite to carry out, and the server's word on it.
      if (type === 'node_join_request') {
        if (admission) {
          // 6525cp: every answer the node gives no word of its own is named here —
          // a red P186 read „no join line at all“ and nobody could say why.
          const why = await admission.receive(msg);
          if (JOIN_SILENT_REASONS.has(why)) {
            const who = typeof msg?.user_id === 'string' ? msg.user_id.slice(0, 8) : '?';
            log(`[haus] Beitritt von ${who}… nicht übernommen: ${why}`);
          }
        }
        return true;
      }
      // 3510fl: the house's servers linked in one call (callNet, call-net.js).
      if (type === 'node_call_link') { callNet?.onLink(msg, send, origin); return true; }
      if (type === 'node_call_unlink') { callNet?.onUnlink(msg, origin); return true; }
      if (type === 'node_call_forward_token_request') { callNet?.answerTokenRequest(msg, send); return true; }
      if (type === 'node_call_forward_token') { callNet?.onToken(msg); return true; }

      // 3510dd: the server's answer whether a founder device is online.
      if (type === 'node_founder_online') {
        mlsCommitter?.onFounderOnline(msg);
        return true;
      }
      if (type === 'node_join_respond_result') {
        if (admission) await admission.onResult(msg);
        return true;
      }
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
        // 5530du: a guest the node itself seated (`callGuest`, never read from a
        // frame) passed the node's own ban, block and age checks at the seat.
        if (!(callGuest || await verifyAdmission(msg.admission, { spaceId: ownSpaceId ?? spaceId, deviceId: identity, keys: admissionKeys }))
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

      // 3510ds: the 1217 sync kinds (`space_member_roster`, `room_tasks_sync`,
      // `calendar_sync` …) and the attachment notices are gone — nobody sends
      // them; the node's house state comes over its Olm line (3510cu).

      // Call-Pakete (Aufgabe 25): der Knoten führt den Roster des laufenden
      // Calls mit (in memory, 3510ds). Inhalt (Bild/Ton) sieht der Knoten
      // nicht — die laufen Mesh-only Peer↔Peer ausserhalb des Knoten-Pfades.
      // 3510ds: no frame goes into a log on the node's disk any more (Aras
      // 3510t: no house data on its disk; the log had no reader).
      if (type.startsWith('space_call_')) {
        const spaceId = String(msg.spaceId ?? msg.space_id ?? msg.room ?? 'unknown');

        if (type === 'space_call_joined') {
          const participants = Array.isArray(msg.participants) ? msg.participants.map(String) : [];
          writeCallRoster(spaceId, {
            participants,
            moderatorId: msg.moderatorId ?? null,
            // 5657a: the server's moderator set and guests, for the call frames on the house line.
            moderatorIds: idList(msg.moderatorIds),
            guestIds: idList(msg.guestIds) ?? [],
            startTime: msg.startTime ?? null,
            mode: msg.mode ?? 'mesh',
            // 5658a: the call's SFU as the server named it — a join over the house line hears the same.
            sfu: { available: !!msg.sfuAvailable, threshold: msg.sfuThreshold ?? null, url: msg.sfuUrl ?? null },
            mutedBy: {},
            updatedAt: new Date().toISOString(),
          });
        } else if (type === 'space_call_participant_joined') {
          const deviceId = msg.deviceId == null ? null : String(msg.deviceId);
          if (deviceId) {
            const roster = readCallRoster(spaceId) ?? {
              participants: [], moderatorId: null, startTime: null, mode: 'mesh', mutedBy: {},
            };
            if (!roster.participants.includes(deviceId)) roster.participants.push(deviceId);
            roster.mode = msg.mode ?? roster.mode ?? 'mesh';
            takeCallSets(roster, msg); // 5657a
            roster.updatedAt = new Date().toISOString();
            writeCallRoster(spaceId, roster);
          }
        } else if (type === 'space_call_participant_left') {
          const deviceId = msg.deviceId == null ? null : String(msg.deviceId);
          const roster = readCallRoster(spaceId);
          if (roster) {
            roster.participants = (roster.participants ?? []).filter((id) => id !== deviceId);
            if (msg.moderatorId !== undefined) roster.moderatorId = msg.moderatorId;
            takeCallSets(roster, msg); // 5657a
            if (Array.isArray(roster.guestIds)) roster.guestIds = roster.guestIds.filter((id) => id !== deviceId);
            if (Array.isArray(roster.moderatorIds)) roster.moderatorIds = roster.moderatorIds.filter((id) => id !== deviceId);
            if (roster.mutedBy && deviceId) delete roster.mutedBy[deviceId];
            roster.updatedAt = new Date().toISOString();
            if (roster.participants.length === 0) {
              // Call ist beendet — Roster löschen.
              callRosters.delete(spaceId);
            } else {
              writeCallRoster(spaceId, roster);
            }
          }
        } else if (type === 'space_call_muted_by_moderator') {
          const targetId = msg.targetId == null ? null : String(msg.targetId);
          if (targetId) {
            const roster = readCallRoster(spaceId);
            if (roster) {
              roster.mutedBy = roster.mutedBy ?? {};
              roster.mutedBy[targetId] = msg.track ?? 'audio';
              roster.updatedAt = new Date().toISOString();
              writeCallRoster(spaceId, roster);
            }
          }
        }
        // `space_call_sdp`/`space_call_ice`/`space_call_kicked` ändern den
        // Roster nicht direkt — `kicked` wird vom nachfolgenden
        // `participant_left`-Broadcast erledigt, SDP/ICE sind Pair-Handshake-
        // Frames.
        return true;
      }

      // 3510ds: a frame no handler takes is dropped — before, it went whole
      // into a log on the node's disk (no reader; Aras 3510t: no house data on
      // its disk). Its kind and room are said, never its content.
      const room = String(msg.room ?? msg.space_id ?? 'global').slice(0, 80);
      log(`[handlers] Rahmen „${type.slice(0, 40)}“ @ ${room} — nicht gehalten`);
      return false;
    },

    /** 3510ds: the roster of the live call in a house (for the status and the smoke test). */
    callRoster(spaceId) { return readCallRoster(spaceId); },
  };
}
