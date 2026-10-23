/**
 * Device-Sync-Mesh — direkter Gerät-zu-Gerät-Transport für den Geräte-Abgleich
 * (Aufgabe 577l, Befund aus 577k Punkt 1+2).
 *
 * WARUM: Bis 577l lief der Geräte-Sync IMMER über den Signaling-Server
 * durchgereicht (`device-sync.ts` schickte jedes — E2E-verschlüsselte — Ereignis
 * per WS in den Raum `device-sync:<channelId>`, der Server reichte es live an alle
 * anderen eigenen Geräte weiter). Das ist genau das von der Eisernen Regel
 * verbotene Durchreichen: der Server berührt die Daten und die Last skaliert mit
 * der Nutzerzahl. 577k Punkt 1+2: der Server soll die Daten NIE berühren, Default
 * ist direktes P2P, der Server hilft nur beim Sich-Finden — Durchreichen einzig
 * als Live-Notweg, wenn direktes P2P am Netz (NAT/CGNAT) physikalisch scheitert.
 *
 * WIE: Pro EIGENEM Peer-Gerät eine direkte WebRTC-DataChannel-Verbindung. Das
 * Signaling (Offer/Answer/ICE) läuft über einen Pro-Paar-Raum `dsrtc:<hash>` —
 * dieser Raumname trägt KEINEN der Sonder-Präfixe, der Signaling-Server begrenzt
 * ihn darum auf 2 Teilnehmer und relayed die Signaling-Frames zwischen genau den
 * zwei Geräten (kein Server-Umbau nötig, gleiche bewährte 1:1-Mechanik wie
 * `p2p-manager.ts`). Der DataChannel ist eine REINE LEITUNG: er trägt den bereits
 * AES-GCM-verschlüsselten `WireEnvelope`-String unverändert. DTLS sichert den
 * Transport, der Inhalt ist schon E2E (662: HKDF-Schlüssel aus dem Konto-Geheimnis,
 * account-secret.ts — einem client-only Zufallswert, den der Server nie sieht;
 * früher kam der Schlüssel aus dem eudi_hash, den der Server im Klartext kennt und
 * hätte nachrechnen können) — der Server sieht selbst bei MITM nur Ciphertext, und
 * nur der Halter des Sync-Schlüssels kann gültige Pakete erzeugen. Darum braucht
 * diese Leitung KEINE eigene ECDH-/Signal-Schicht.
 *
 * LIVE-NOTWEG: Öffnet der direkte DataChannel auch nach mehreren Versuchen nicht
 * (strenges NAT/CGNAT), aber der Peer ist im Paar-Raum online, wird derselbe Frame
 * über den Paar-Raum-WS relayed. Der Server reicht ihn GEZIELT an das eine
 * Peer-Gerät durch (kein Broadcast), live, nichts gespeichert — exakt der erlaubte
 * blinde Live-Bote. Direkte Versuche laufen WEITER, sodass die Leitung zurück auf
 * direkt upgradet, sobald das Netz es zulässt (der Notweg bleibt nicht kleben).
 * Ist der Peer offline, geht NICHTS über den Server; das Ereignis wartet in der
 * lokalen Outbox (device-sync-outbox.ts) und wird beim nächsten Treffen über den
 * Snapshot nachgezogen.
 *
 * Was der Server im Notweg sieht: den E2E-verschlüsselten Inhalt (kann ihn NICHT
 * öffnen) plus die ohnehin nötigen Routing-/Stück-Metadaten (Sender-Geräte-ID +
 * Outbox-Ack-ID aus dem Umschlag, bei großen Frames die Stück-Zählung) — nie
 * Klartext. Das ist Transport, keine Aufweichung der Verschlüsselung.
 */

import { logDiag, shortId as diagShortId } from "@/app/lib/diagnostics";
import { getSignalingMux, type SignalingMux, type MuxRoomHandlers } from "@/app/lib/signaling-mux";

// 740: Signaling-URL, Heartbeat, Backoff-Reconnect, Auftau-Staffelung und Jitter
// leben jetzt EINMAL im gemeinsamen SignalingMux (eine Leitung für Chat- UND
// Geräte-Sync-Rooms). Diese Klasse steuert nur noch die WebRTC-/Mesh-Schicht pro
// Peer und meldet ihre Paar-Rooms über den Mux an.

// Direkter Verbindungsversuch: solange der Peer im Paar-Raum online ist und kein
// Kanal steht, wird er regelmäßig (neu) versucht — so kommt die Leitung nach einem
// transienten ICE-Verlust wieder hoch UND ein Notweg-Link upgradet zurück auf
// direkt, sobald das Netz (NAT) sich bessert. Kein einmaliger Watchdog.
const DIRECT_RETRY_INTERVAL_MS = 10_000;
// Erst nach so vielen erfolglosen direkten Versuchen (≈ Versuche × Intervall) darf
// der Live-Notweg (Server-Relay) zum SENDEN benutzt werden — vorher wartet die
// Outbox. Verhindert, dass der Server vor einem echten P2P-Scheitern berührt wird.
const RELAY_AFTER_ATTEMPTS = 2;
// So lange darf ein Offer auf seine Antwort warten, bevor der Aufbau als hängend
// gilt (1667 — die volle Begründung steht in `attemptDirect`). Zwei volle Takte:
// die Gegenseite holt für ihre Antwort erst noch ICE-Server (bis zu 5 s Wartefrist,
// `p2p-manager`), dazu zweimal den Weg über den Server. Wer hier kürzer misst,
// verwirft gesunde Aufbauten und zahlt jedes Mal eine neue ICE-Sammlung.
const HANDSHAKE_STALL_MS = 2 * DIRECT_RETRY_INTERVAL_MS;
// Ein WebRTC-DataChannel hat ein Nachrichten-Größenlimit (SCTP, plattformabhängig
// ~64–256 KB). Snapshots (Kalender/Wolke-Index/Chat-Backfill/Profil mit Avatar)
// können größer werden — darum große Frames stückeln und beim Empfänger wieder
// zusammensetzen (transparent für device-sync). Sicher unter dem kleinsten Limit.
const CHUNK_SIZE = 48_000;
// Reassembly-Deckel: weit über jedem realen Snapshot, reiner Speicher-Schutz.
const MAX_CHUNKS = 4_000;
// Höchstens so viele unfertige Frames gleichzeitig pro Leitung zwischenpuffern —
// bricht ein Transfer ab, wird der älteste verworfen (Speicher-Schutz).
const MAX_INFLIGHT_FRAMES = 32;
// 2943: pause between two pieces of a split frame on the relay path (no
// DataChannel buffer to wait on there).
const RELAY_CHUNK_GAP_MS = 25;
// 2943: a frame of more pieces than this (≈ 3 MB) is paced slower on the relay.
const RELAY_LONG_FRAME_CHUNKS = 64;
const RELAY_CHUNK_GAP_LONG_MS = 60;
// 2943: an unfinished frame that got no new piece for this long is dropped (a
// transfer cut off mid-way — e.g. by teardownPeer while relay pieces still
// trickle in — would otherwise hold its pieces until 32 newer frames push it out).
const CHUNK_STALE_MS = 60_000;

/** Stück eines gestückelten Frames. `__dsc` = Frame-ID, `i` = Index, `n` = Anzahl. */
interface ChunkFrame {
  __dsc: string;
  i: number;
  n: number;
  d: string;
}

export type MeshPeerState = "offline" | "connecting" | "connected" | "relay";

/** Eine WebRTC-Leitung zu EINEM eigenen Peer-Gerät über dessen Paar-Raum. */
interface PeerLink {
  peerId: string;
  roomId: string;
  pc: RTCPeerConnection | null;
  channel: RTCDataChannel | null;
  state: MeshPeerState;
  /** Peer ist im Paar-Raum anwesend (online) — aus joined.peers / peer_joined. */
  peerPresent: boolean;
  destroyed: boolean;
  /** Periodischer direkter Verbindungsversuch (solange Peer present, kein Kanal). */
  retryTimer?: ReturnType<typeof setTimeout>;
  /** Anzahl erfolgloser direkter Versuche seit dem letzten offenen Kanal. */
  attempts?: number;
  /**
   * Zählwerk der WebRTC-Anläufe (1667). Jeder `teardownPeer` zählt hoch; ein
   * laufender `startWebRTC` merkt sich den Stand bei seinem Beginn und bricht ab,
   * sobald er nicht mehr stimmt. Nötig, weil der Aufbau ASYNCHRON ist (Modul
   * nachladen, ICE-Server holen, Offer bauen): fällt der Peer in dieser Zeit weg,
   * räumt der Abbau eine PC weg, die es noch gar nicht gibt — der Anlauf legte sie
   * danach an, und sie blieb als Waise stehen. Genau das war der Befund aus 1667.
   */
  gen?: number;
  /** Beginn des laufenden Aufbaus (für {@link HANDSHAKE_STALL_MS}). */
  handshakeAt?: number;
  /** Trickle-ICE-Puffer (vor setRemoteDescription eingetroffene Kandidaten). */
  pendingIce?: RTCIceCandidateInit[];
  /** Reassembly-Puffer für gestückelte Frames (Frame-ID → Teile). */
  chunkBuf?: Map<string, { parts: (string | undefined)[]; got: number; n: number; at: number }>;
}

export interface DeviceSyncMeshCallbacks {
  /** Ein (noch verschlüsselter) Frame-String ist von einem Peer eingetroffen. */
  onFrame: (raw: string, fromPeer: string) => void;
  /** Ein Peer ist frisch ERREICHBAR geworden — entweder der direkte DataChannel
   *  ging auf, ODER er fiel auf den Live-Notweg zurück (online, aber direkt
   *  unerreichbar). In beiden Fällen: Outbox nachreichen + Snapshot anfordern. */
  onPeerReachable: (peerId: string) => void;
  /** 3510z: a peer came into or left its pair room — who of my own devices is
   *  there now changed ({@link DeviceSyncMesh.presentPeerIds}). */
  onPresenceChange?: () => void;
}

export class DeviceSyncMesh {
  private links = new Map<string, PeerLink>();
  /** 740: die gemeinsame Signaling-Leitung (geteiltes Singleton mit p2p-manager
   *  und der zweiten Mesh-Instanz für Nest). Alle Paar-Rooms laufen hierüber. */
  private readonly mux: SignalingMux = getSignalingMux();
  private channelId: string | null = null;
  private ownDeviceId: string | null = null;
  private cb: DeviceSyncMeshCallbacks;
  private stopped = true;
  /** Cache: peerId → Paar-Raum-ID (HKDF-frei, reines SHA-256 über das Paar). */
  private roomCache = new Map<string, string>();
  /**
   * Paar-Raum-Präfix. Default `dsrtc:` (Geräte-Sync). Eine ZWEITE Mesh-Instanz
   * auf denselben Geräten (z.B. der Nest-Byte-Transport, 577h) MUSS einen anderen
   * Präfix nutzen: sonst träfen sich zwei WS desselben Geräts im selben Paar-Raum,
   * der Server begrenzt ihn auf 2 → der echte Peer würde abgewiesen. Verschiedene
   * Präfixe = verschiedene Räume = zwei unabhängige Leitungen pro Peer.
   * Trägt KEINEN Sonder-Präfix → Server-Limit 2 (gleiche 1:1-Mechanik). */
  private roomPrefix: string;

  constructor(cb: DeviceSyncMeshCallbacks, roomPrefix = "dsrtc:") {
    this.cb = cb;
    this.roomPrefix = roomPrefix;
  }

  start(channelId: string, ownDeviceId: string): void {
    this.channelId = channelId;
    this.ownDeviceId = ownDeviceId;
    this.stopped = false;
  }

  stop(): void {
    this.stopped = true;
    for (const link of this.links.values()) this.teardownLink(link, true);
    this.links.clear();
  }

  connectedPeerCount(): number {
    let n = 0;
    for (const link of this.links.values()) if (link.state === "connected") n++;
    return n;
  }

  /**
   * 2943: reachable = a frame sent now would actually leave. 'relay' only
   * carries while the peer is present in the pair room (emitFrame drops it
   * otherwise) — counting a relay link without presence burned the initial-
   * snapshot ask budget on frames that never went out.
   */
  private linkReachable(link: PeerLink): boolean {
    if (link.state === "connected") return true;
    return link.state === "relay" && link.peerPresent;
  }

  /** Anzahl Peers, die direkt ODER über den Notweg gerade erreichbar sind. */
  reachablePeerCount(): number {
    let n = 0;
    for (const link of this.links.values()) if (this.linkReachable(link)) n++;
    return n;
  }

  /**
   * 3510z: IDs of my own devices that are there right now — in the pair room or
   * reachable. Wider than {@link reachablePeerIds}: a sibling whose direct line
   * is still being built is already online, and it is online that decides which
   * device acts for a house (founder-acting.ts).
   */
  presentPeerIds(): string[] {
    const ids: string[] = [];
    for (const [peerId, link] of this.links) if (link.peerPresent || this.linkReachable(link)) ids.push(peerId);
    return ids;
  }

  private setPresent(link: PeerLink, present: boolean): void {
    if (link.peerPresent === present) return;
    link.peerPresent = present;
    try { this.cb.onPresenceChange?.(); } catch { /* a listener must not break the line */ }
  }

  /** IDs aller gerade erreichbaren Peers (direkter Kanal ODER Notweg) — 607g. */
  reachablePeerIds(): string[] {
    const ids: string[] = [];
    for (const [peerId, link] of this.links) if (this.linkReachable(link)) ids.push(peerId);
    return ids;
  }

  /** Ist ein bestimmtes Peer-Gerät gerade erreichbar (direkter Kanal ODER Notweg)? */
  isReachable(peerId: string): boolean {
    const link = this.links.get(peerId);
    return !!link && this.linkReachable(link);
  }

  /** Steht ein DIREKTER offener DataChannel zu einem Peer (für Byte-Backpressure)? */
  hasDirectChannel(peerId: string): boolean {
    const link = this.links.get(peerId);
    return !!link?.channel && link.channel.readyState === "open";
  }

  /** Sendepuffer-Füllstand des direkten Kanals zu einem Peer (0 = kein direkter Kanal). */
  channelBufferedAmount(peerId: string): number {
    const link = this.links.get(peerId);
    const ch = link?.channel;
    return ch && ch.readyState === "open" ? ch.bufferedAmount : 0;
  }

  /**
   * Die Menge der zu pflegenden Peer-Geräte setzen (eigene, nicht-getrennte
   * Geräte aus der EUDI-Registry). Neue bekommen eine Leitung, weggefallene
   * werden abgebaut. Idempotent — bei jedem Re-Seed aufrufbar.
   */
  async setPeers(peerIds: string[]): Promise<void> {
    if (this.stopped || !this.channelId || !this.ownDeviceId) return;
    const own = this.ownDeviceId;
    const wanted = new Set(peerIds.filter((id) => id && id !== own));
    // Weggefallene Geräte trennen.
    for (const [peerId, link] of this.links) {
      if (!wanted.has(peerId)) {
        this.teardownLink(link, true);
        this.links.delete(peerId);
      }
    }
    // Neue Geräte verbinden. Den Link-Platz SYNCHRON reservieren (vor jedem await),
    // sonst kann ein gleichzeitiger setPeers-Aufruf (Seed + Lifecycle-Neustart
    // beim Start) denselben Peer doppelt anlegen → zwei WS in denselben Paar-Raum →
    // Server-Limit 2 → der echte Peer wird mit „Room full" abgewiesen.
    const toBoot: PeerLink[] = [];
    for (const peerId of wanted) {
      if (this.links.has(peerId)) continue;
      const link: PeerLink = {
        peerId,
        roomId: "",
        pc: null,
        channel: null,
        state: "offline",
        peerPresent: false,
        destroyed: false,
      };
      this.links.set(peerId, link); // synchrone Reservierung
      toBoot.push(link);
    }
    // Paar-Raum-ID auflösen (SHA-256) und den Room auf der gemeinsamen Leitung
    // registrieren — die Reservierung steht schon.
    for (const link of toBoot) {
      if (link.destroyed || this.stopped) continue;
      link.roomId = await this.pairRoom(link.peerId);
      if (link.destroyed || this.stopped) continue;
      this.mux.joinRoom(link.roomId, this.linkHandlers(link));
    }
  }

  /**
   * Einen Frame an ALLE eigenen Geräte schicken (Broadcast). Pro Peer: über den
   * offenen DataChannel, sonst — falls der Peer online aber direkt unerreichbar
   * ist (Notweg) — über den Paar-Raum-Relay. Offline-Peers werden übersprungen
   * (die Outbox hält das Ereignis lokal).
   */
  broadcast(raw: string): string[] {
    // 2943: returns the peers the frame actually left for (device-sync keeps
    // its outbox drain from sending the same entry to them again at once).
    const reached: string[] = [];
    for (const link of this.links.values()) if (this.sendOnLink(link, raw)) reached.push(link.peerId);
    return reached;
  }

  /**
   * 2949am: Send ONE frame to a peer and wait for the line first — on the
   * direct channel until its send buffer has drained, on the relay path a short
   * gap (the shared line has no buffer reading of its own, see sendChunks).
   * `false` = it did not leave (peer gone, channel closed). For a caller that
   * streams many frames in a row: `sendTo` in a tight loop overruns the
   * channel buffer, the browser throws, and `emitFrame` swallows it.
   */
  async sendToPaced(peerId: string, raw: string): Promise<boolean> {
    const link = this.links.get(peerId);
    if (!link) return false;
    if (link.channel && link.channel.readyState === "open") await this.waitForChannelDrain(link);
    else await new Promise<void>((resolve) => setTimeout(resolve, RELAY_CHUNK_GAP_MS));
    if (link.destroyed) return false;
    return this.sendOnLink(link, raw);
  }

  /** Einen Frame gezielt an EIN Gerät schicken (z.B. Snapshot-Antwort / Ack). */
  sendTo(peerId: string, raw: string): boolean {
    const link = this.links.get(peerId);
    return link ? this.sendOnLink(link, raw) : false;
  }

  /** Tote/eingefrorene gemeinsame Leitung sofort proben/neu aufbauen (App-
   *  Vordergrund / Netz-Wiederkehr). 740: EINE Leitung statt N Paar-Raum-Sockets
   *  — der Mux probt/reconnectet sie einmal (der Auftau-Sturm ist strukturell weg).
   *  Zusätzlich pro online-Peer ohne direkten Kanal sofort einen frischen direkten
   *  Versuch anstoßen (upgradet einen Notweg-Link zügig zurück auf direkt). Bleibt
   *  öffentliches API (device-sync.ts / nest rufen es beim Weckruf). */
  nudgeAll(): void {
    if (this.stopped) return;
    this.mux.wake();
    for (const link of this.links.values()) {
      if (link.peerPresent && (!link.channel || link.channel.readyState !== "open")) {
        this.attemptDirect(link);
      }
    }
  }

  // ── Transport-Auswahl ──────────────────────────────────────────────────────

  /** Einen (schon verschlüsselten) Frame senden — bei Überlänge gestückelt. */
  private sendOnLink(link: PeerLink, raw: string): boolean {
    if (raw.length <= CHUNK_SIZE) return this.emitFrame(link, raw);
    if (!this.hasDirectChannel(link.peerId) && !this.linkReachable(link)) return false;
    // Großer Frame (Snapshot): stückeln und mit Backpressure rausschieben, damit
    // der DataChannel-Sendepuffer nicht überläuft (fire-and-forget wie der Aufrufer).
    const id = crypto.randomUUID();
    const total = Math.ceil(raw.length / CHUNK_SIZE);
    void this.sendChunks(link, id, raw, total);
    return true;
  }

  private async sendChunks(link: PeerLink, id: string, raw: string, total: number): Promise<void> {
    for (let i = 0; i < total; i++) {
      if (link.destroyed) return;
      await this.waitForChannelDrain(link);
      // 2943: the link went away mid-transfer — the rest would be dropped in
      // emitFrame anyway; the receiver discards the half frame, the sender's
      // next meeting resends.
      if (!this.hasDirectChannel(link.peerId) && !this.linkReachable(link)) return;
      const d = raw.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
      const frame: ChunkFrame = { __dsc: id, i, n: total, d };
      // 2943: a piece that did not leave ends the transfer — the receiver would
      // drop the half frame anyway, and pushing the rest into a line that
      // refuses only piles up work. The sender's next meeting resends.
      if (!this.emitFrame(link, JSON.stringify(frame))) return;
      // 2943: the relay path has no send-buffer reading of its own (the shared
      // signaling line does not expose its socket's `bufferedAmount`) — pace
      // the pieces instead of pushing up to MAX_CHUNKS × CHUNK_SIZE into the
      // socket at once. The gap grows with the frame: a big snapshot over the
      // relay must not starve the line's other rooms (calls, chats).
      if (i + 1 < total && !(link.channel && link.channel.readyState === "open")) {
        const gap = total > RELAY_LONG_FRAME_CHUNKS ? RELAY_CHUNK_GAP_LONG_MS : RELAY_CHUNK_GAP_MS;
        await new Promise<void>((resolve) => setTimeout(resolve, gap));
      }
    }
  }

  /** Wartet, bis der DataChannel-Sendepuffer abgeflossen ist (nur direkter Kanal —
   *  der Notweg-Relay läuft über die WS, die ihre eigene Pufferung hat). */
  private async waitForChannelDrain(link: PeerLink): Promise<void> {
    const ch = link.channel;
    if (!ch || ch.readyState !== "open" || ch.bufferedAmount <= 256_000) return;
    await new Promise<void>((resolve) => {
      const timer = setInterval(() => {
        if (link.destroyed || !link.channel || link.channel.readyState !== "open" ||
            link.channel.bufferedAmount <= 64_000) {
          clearInterval(timer);
          resolve();
        }
      }, 50);
    });
  }

  /** Genau einen Frame-String über den direkten Kanal ODER den Notweg-Relay raus. */
  private emitFrame(link: PeerLink, frame: string): boolean {
    if (link.channel && link.channel.readyState === "open") {
      try {
        link.channel.send(frame);
        return true;
      } catch {
        /* Kanal kippt → ggf. Notweg unten */
      }
    }
    // Direkt nicht möglich. Nur wenn der Peer online ist UND der direkte Pfad als
    // gescheitert gilt (Notweg-Zustand), über den Server-Relay gezielt durchreichen.
    if (link.state === "relay" && link.peerPresent && this.mux.isRoomJoined(link.roomId)) {
      if (this.mux.sendToRoom(link.roomId, { _dsrelay: frame })) {
        logDiag("sync", "notweg relay", `peer=${diagShortId(link.peerId)}`); // 564b
        return true;
      }
    }
    // Sonst: Peer offline / Kanal noch im Aufbau → nichts senden, Outbox wartet.
    return false;
  }

  /**
   * Einen eingetroffenen Frame-String (von DataChannel oder Notweg) verarbeiten:
   * ist es ein Stück, zwischenpuffern und beim letzten Stück zusammensetzen; sonst
   * direkt an device-sync durchreichen. Alle eingehenden Frames sind ≤ CHUNK_SIZE
   * (+ kleiner Overhead), das Parsen zur Erkennung ist damit beschränkt.
   */
  private receiveFrame(link: PeerLink, data: string): void {
    let chunk: ChunkFrame | null = null;
    if (data.length <= CHUNK_SIZE + 256 && data.indexOf('"__dsc"') !== -1) {
      try {
        const p = JSON.parse(data);
        if (p && typeof p.__dsc === "string" && typeof p.i === "number" &&
            typeof p.n === "number" && typeof p.d === "string") {
          chunk = p as ChunkFrame;
        }
      } catch { /* kein Stück → ganzer Frame */ }
    }
    if (!chunk) {
      this.cb.onFrame(data, link.peerId);
      return;
    }
    // 3642at: index and count are whole numbers — a piece numbered 0.5 could
    // finish a frame with garbled text, and a fractional count made
    // `new Array(n)` throw inside the handler (the core's rule, too).
    if (!Number.isInteger(chunk.n) || !Number.isInteger(chunk.i)) return;
    if (chunk.n <= 0 || chunk.n > MAX_CHUNKS || chunk.i < 0 || chunk.i >= chunk.n) return;
    const buf = (link.chunkBuf ??= new Map());
    const now = Date.now();
    for (const [fid, e] of buf) if (now - e.at > CHUNK_STALE_MS) buf.delete(fid);
    let entry = buf.get(chunk.__dsc);
    if (!entry) {
      // Deckel auf gleichzeitig offene (unfertige) Frames — ein abgebrochener
      // Transfer (Sender weg / Transport-Wechsel mitten in der Sequenz) darf nicht
      // unbegrenzt liegen bleiben. Ältesten (zuerst eingefügten) verwerfen.
      while (buf.size >= MAX_INFLIGHT_FRAMES) {
        const oldest = buf.keys().next().value;
        if (oldest === undefined) break;
        buf.delete(oldest);
      }
      entry = { parts: new Array(chunk.n), got: 0, n: chunk.n, at: now };
      buf.set(chunk.__dsc, entry);
    } else if (entry.n !== chunk.n) {
      // 2943: a piece claiming a different total for the same frame id is not
      // part of this frame — mixing it in could finish the frame early or never.
      return;
    }
    if (entry.parts[chunk.i] === undefined) {
      entry.parts[chunk.i] = chunk.d;
      entry.got++;
      entry.at = now;
    }
    if (entry.got === entry.n) {
      buf.delete(chunk.__dsc);
      this.cb.onFrame(entry.parts.join(""), link.peerId);
    }
  }

  // ── Paar-Raum-Signaling ─────────────────────────────────────────────────────

  /**
   * 740: Handler-Set für einen Paar-Room auf der gemeinsamen Leitung. Bündelt, was
   * früher `ws.onopen`/`onmessage`/`onclose` pro eigener WS taten. Die Mesh-/WebRTC-
   * Schicht (pc, channel, Direct-Retry-Treppe, Notweg-Umschaltung) bleibt hier;
   * Leitung/Heartbeat/Reconnect/selfId-Verdrängung managt der Mux (eine Leitung für
   * alle Chat- UND Geräte-Sync-Rooms). Kein onLineOpen nötig: der Mux re-joint bei
   * Reconnect selbst, und das folgende joined/peer_joined stößt den Aufbau an.
   */
  private linkHandlers(link: PeerLink): MuxRoomHandlers {
    return {
      // Leitung weg (Mux reconnectet). Früher ws.onclose: WebRTC-Peer abbauen,
      // peerPresent zurück, state 'offline' (außer Notweg-Zustand — der trägt ohne
      // Leitung ohnehin nicht; beim nächsten joined baut der Link neu auf).
      //
      // 2943: also a 'relay' link falls to 'offline' here. Keeping 'relay' meant
      // the next joined never counted as a fresh meeting (markRelay saw
      // wasReachable and skipped onPeerReachable) — outbox drain and snapshot
      // request were not repeated after the line came back.
      onLineDown: () => {
        if (link.destroyed) return;
        this.teardownPeer(link);
        this.setPresent(link, false);
        link.attempts = 0;
        link.state = "offline";
        this.clearRetry(link);
      },
      // joined: Peer schon im Raum (peers>=2) → anwesend; der Initiator (kleinere
      // deviceId) baut auf, der andere wartet auf den Offer.
      onJoined: (peers) => {
        if (link.destroyed) return;
        if (typeof peers === "number" && peers >= 2) this.onPeerPresent(link);
      },
      // Ein Peer ist (wieder) beigetreten → anwesend, Aufbau anstoßen.
      onPeerJoined: () => {
        if (link.destroyed) return;
        this.onPeerPresent(link);
      },
      onPeerLeft: () => {
        if (link.destroyed) return;
        this.setPresent(link, false);
        link.attempts = 0;
        this.teardownPeer(link);
        link.state = "offline";
        this.clearRetry(link);
      },
      /**
       * Der Server hat den Paar-Raum verweigert (1378 Schritt D).
       *
       * Diese Rückmeldung war bis 1378 NICHT verdrahtet — der Handler-Satz kannte
       * `onLineDown`/`onJoined`/`onPeerJoined`/`onPeerLeft`/`onSignal`, und
       * `onRejected` fiel unter den Tisch. Der Link blieb still auf `offline`
       * stehen: kein WebRTC-Versuch, kein Notweg, kein Wort im Protokoll. Zwei
       * eigene Geräte hörten damit auf, sich abzugleichen, und nichts zeigte es
       * an — das ist die Sorte herabgesetzter Zustand, die **S6** verbietet.
       *
       * Was hier passiert, ist bewusst kein Reparaturversuch: den frischen
       * Nachweis legt der Mux selbst einmal nach (`proof_required`), und wenn
       * auch der nicht trägt, ist es ein echtes Nein. Der Link fällt dann sauber
       * auf `offline` und sagt es im Protokoll, statt in einer engen Schleife
       * gegen eine verschlossene Tür zu laufen.
       *
       * Ausnahme `full` (1902): diesen vorübergehenden Grund fasst der Mux selbst
       * begrenzt nach; kommt der Raum frei, läuft das `joined` durch `onJoined`.
       *
       * WANN ER ES SONST WIEDER VERSUCHT, und zwar genau: erst wenn die ganze Leitung
       * neu aufgebaut wird — dann joint der Mux alle seine Räume in einer Welle.
       * NICHT über den Weck-Takt: `setPeers` überspringt einen Link, den es schon
       * gibt, und `nudgeAll` weckt nur die Leitung und versucht WebRTC bei
       * ANWESENDEN Peers; beide joinen nichts neu. Für den Fall, der einen
       * Menschen betrifft — der Nachweis lässt sich nicht leisten —, ist das
       * kein Warten auf Zufall: sein „Jetzt ausweisen" baut die Leitung eigens
       * neu auf (`signaling-mux.ts`, `onReprove`).
       */
      onRejected: (reason) => {
        if (link.destroyed) return;
        logDiag(
          "sync",
          "Paar-Raum verweigert",
          `peer=${diagShortId(link.peerId)} grund=${reason}`,
        );
        this.teardownPeer(link);
        this.setPresent(link, false);
        link.state = "offline";
        this.clearRetry(link);
      },
      // Signaling-Frames (offer/answer/ice) UND der Live-Notweg-Frame (_dsrelay).
      onSignal: (msg) => { void this.handleLinkSignal(link, msg); },
    };
  }

  /**
   * Ein Frame für einen Paar-Room (vom Mux nach `room` demultiplext). Enthält den
   * früheren onSignal-Switch OHNE die Lifecycle-Typen (pong/joined/peer_joined/
   * peer_left → Mux-Handler oben).
   */
  private async handleLinkSignal(link: PeerLink, parsed: any): Promise<void> {
    if (link.destroyed || !parsed || typeof parsed !== "object") return;

    // Live-Notweg-Frame eines Peers (er erreicht uns direkt nicht) → wie ein
    // DataChannel-Frame behandeln (inkl. Stück-Zusammensetzung).
    if (typeof parsed._dsrelay === "string") {
      // 3642l: a relay frame proves the peer is here AND cannot reach us
      // directly. Our own side may still stand on "connecting" or "offline" —
      // then `emitFrame` dropped every answer to it, the sealed `_dsack2`
      // receipt above all, and the sender never heard back although the
      // change applied (N1 finding, card 0.133). So our side takes the relay
      // too; the direct attempts go on and win back once a channel opens.
      this.setPresent(link, true);
      if (!(link.channel && link.channel.readyState === "open")) this.markRelay(link);
      this.receiveFrame(link, parsed._dsrelay);
      return;
    }

    if (parsed.type === "offer") {
      // Offer empfangen → als Responder beantworten (auch falls wir uns selbst für
      // den Initiator hielten — letzter Offer gewinnt, kein Deadlock).
      this.setPresent(link, true);
      await this.startWebRTC(link, false, parsed);
      return;
    }

    if (parsed.type === "answer" && link.pc) {
      try {
        await link.pc.setRemoteDescription({ type: "answer", sdp: parsed.sdp });
        await this.flushPendingIce(link);
      } catch { /* ignorieren */ }
      return;
    }

    if (parsed.type === "ice") {
      await this.addOrQueueIce(link, parsed.candidate);
      return;
    }
  }


  /**
   * Ist dieser Anlauf überholt? (1667) — der Link wurde seit seinem Beginn
   * abgebaut (Peer weg, Leitung weg, ein neuerer Anlauf gestartet). Dann darf er
   * nichts mehr anfassen: keine PC hinterlassen, kein Offer/Answer senden, und
   * vor allem nichts abreißen, was inzwischen ein NEUERER Anlauf aufgebaut hat.
   */
  private staleAttempt(link: PeerLink, gen: number): boolean {
    return link.destroyed || this.stopped || link.gen !== gen;
  }

  private async startWebRTC(link: PeerLink, isInitiator: boolean, offerMsg?: any): Promise<void> {
    this.teardownPeer(link); // zählt `gen` hoch — ältere Anläufe sind ab hier überholt
    const gen = link.gen ?? 0;
    let pc: RTCPeerConnection;
    try {
      // p2p-manager NUR lazy laden (Laufzeit, im Browser) — ein statischer Import
      // zöge die WebRTC-Schicht in den Modul-Ladepfad von device-sync und würde
      // Nicht-Vite-Umgebungen (tsx-Smoke-Tests) an `import.meta.env` scheitern.
      const { buildIceServers } = await import("@/app/lib/p2p-manager");
      const iceServers = await buildIceServers();
      if (this.staleAttempt(link, gen)) return;
      pc = new RTCPeerConnection({ iceServers });
    } catch {
      if (!this.staleAttempt(link, gen)) this.armRetry(link);
      return;
    }
    // Zwischen der Prüfung oben und dieser Zuweisung liegt kein `await` — was hier
    // eingetragen wird, findet jeder folgende Abbau auch wieder vor.
    link.pc = pc;
    link.handshakeAt = Date.now();

    pc.onicecandidate = ({ candidate }) => {
      if (link.pc !== pc) return; // Waise aus einem überholten Anlauf
      if (candidate?.type === "relay")
        logDiag("connection", "ICE relay (TURN-Notweg)", `peer=${diagShortId(link.peerId)}`); // 564b
      if (candidate) this.mux.sendToRoom(link.roomId, { type: "ice", candidate });
    };

    pc.onconnectionstatechange = () => {
      if (link.destroyed || link.pc !== pc) return;
      const s = pc.connectionState;
      // `connected`: Den finalen Zustand setzt das DataChannel-onopen (erst dann
      // kann gesendet werden) — hier nichts tun.
      // `disconnected` ist oft transient — WebRTC erholt sich häufig von selbst
      // zurück auf `connected`. Daher NICHT hart abreißen (sonst killt man gesunde
      // Leitungen und erzwingt unnötige Neuverhandlung). Erst `failed` ist endgültig
      // (Browser eskaliert `disconnected`→`failed` nach ICE-Timeout) → PC abreißen
      // und den nächsten Versuch im 10-s-Takt einplanen (kein Sofort-Retry → kein
      // Sturm). attemptDirect schaltet nach RELAY_AFTER_ATTEMPTS auf den Notweg,
      // versucht direkt aber WEITER → Upgrade zurück, sobald das Netz es zulässt.
      if (s === "failed") {
        this.teardownPeer(link);
        if (link.peerPresent) {
          if (link.state === "connected") link.state = "connecting";
          this.armRetry(link);
        }
      }
    };

    pc.ondatachannel = ({ channel }) => {
      if (link.pc !== pc) return; // Waise aus einem überholten Anlauf
      this.bindChannel(link, channel);
    };

    try {
      if (isInitiator) {
        const ch = pc.createDataChannel("dsync", { ordered: true });
        this.bindChannel(link, ch);
        const offer = await pc.createOffer();
        if (this.staleAttempt(link, gen)) return;
        await pc.setLocalDescription(offer);
        if (this.staleAttempt(link, gen)) return;
        this.mux.sendToRoom(link.roomId, { type: "offer", sdp: offer.sdp });
      } else if (offerMsg) {
        await pc.setRemoteDescription({ type: "offer", sdp: offerMsg.sdp });
        if (this.staleAttempt(link, gen)) return;
        await this.flushPendingIce(link);
        const answer = await pc.createAnswer();
        if (this.staleAttempt(link, gen)) return;
        await pc.setLocalDescription(answer);
        if (this.staleAttempt(link, gen)) return;
        this.mux.sendToRoom(link.roomId, { type: "answer", sdp: answer.sdp });
      }
    } catch {
      // Ein überholter Anlauf scheitert im Abbau (die PC ist schon zu) — dann ist
      // hier nichts mehr zu tun; abreißen würde den NEUEN Anlauf treffen.
      if (this.staleAttempt(link, gen)) return;
      this.teardownPeer(link);
      if (link.peerPresent) this.armRetry(link);
    }
  }

  private bindChannel(link: PeerLink, channel: RTCDataChannel): void {
    link.channel = channel;
    channel.onopen = () => {
      if (link.destroyed || link.channel !== channel) return;
      link.state = "connected";
      link.attempts = 0;
      this.clearRetry(link);
      logDiag("sync", "direct channel open", `peer=${diagShortId(link.peerId)}`); // 564b
      this.cb.onPeerReachable(link.peerId);
    };
    channel.onmessage = (ev) => {
      if (link.destroyed || link.channel !== channel) return;
      const raw = typeof ev.data === "string" ? ev.data : "";
      if (raw) this.receiveFrame(link, raw);
    };
    channel.onclose = () => {
      if (link.channel === channel) link.channel = null;
      // Kanal weg, Peer ggf. noch online → erneut direkt versuchen.
      if (!link.destroyed && link.peerPresent) {
        if (link.state === "connected") link.state = "connecting";
        this.attemptDirect(link);
      }
    };
  }

  // ── ICE-Pufferung (wie p2p-manager 538) ──────────────────────────────────────

  private async addOrQueueIce(link: PeerLink, candidate: RTCIceCandidateInit): Promise<void> {
    if (!candidate) return;
    if (link.pc && link.pc.remoteDescription) {
      try { await link.pc.addIceCandidate(candidate); } catch { /* ok */ }
      return;
    }
    (link.pendingIce ??= []).push(candidate);
  }

  private async flushPendingIce(link: PeerLink): Promise<void> {
    const queued = link.pendingIce;
    if (!queued || !queued.length || !link.pc) return;
    link.pendingIce = [];
    for (const candidate of queued) {
      try { await link.pc.addIceCandidate(candidate); } catch { /* ok */ }
    }
  }

  // ── Zustands-Übergänge + direkter Verbindungsversuch ─────────────────────────

  /**
   * Deterministische Initiator-Wahl: das Gerät mit der lexikografisch KLEINEREN
   * Geräte-ID baut den DataChannel auf (sendet den Offer), das andere antwortet.
   * Hängt NICHT von der Join-Reihenfolge ab → kein Glare (kein doppelter Offer),
   * und die Re-Negotiation nach einem transienten Verlust ist eindeutig zuständig.
   */
  private amInitiator(link: PeerLink): boolean {
    return (this.ownDeviceId ?? "") < link.peerId;
  }

  /** Peer ist (wieder) im Paar-Raum anwesend → direkten Aufbau anstoßen. */
  private onPeerPresent(link: PeerLink): void {
    this.setPresent(link, true);
    if (link.state === "connected") return;
    if (link.state !== "relay") link.state = "connecting";
    this.attemptDirect(link);
  }

  /**
   * Einen direkten Verbindungsversuch starten und den nächsten einplanen. Der
   * Initiator baut die PC neu auf (frischer Offer = ICE-Neustart nach Verlust);
   * der Responder wartet auf den Offer. Nach RELAY_AFTER_ATTEMPTS erfolglosen
   * Versuchen wird der Live-Notweg fürs Senden freigeschaltet — die direkten
   * Versuche laufen aber WEITER, sodass die Leitung zurück auf direkt upgradet,
   * sobald das Netz es zulässt.
   */
  private attemptDirect(link: PeerLink): void {
    if (link.destroyed || this.stopped || !link.peerPresent) return;
    if (link.channel && link.channel.readyState === "open") return; // steht schon
    // Läuft schon ein Handshake? Nicht neu aufbauen — sonst verwirft `teardownPeer`
    // in startWebRTC eine in-flight-Aushandlung und die Runde verfällt (doppelter
    // Offer). Den nächsten Takt einplanen und abwarten.
    //
    // 1667 trennt dabei die zwei Zustände, die vorher zusammen standen:
    //
    //  * `connecting` heißt, ICE prüft WIRKLICH. Das endet von selbst — entweder
    //    auf `connected` oder, nach der ICE-Frist des Browsers, auf `failed`, und
    //    `failed` räumt oben auf. Da wird ohne Frist abgewartet.
    //  * `new` heißt, es hat noch gar nicht angefangen: wir haben offeriert und
    //    warten auf die Antwort. Bleibt die aus — ein Offer, das niemanden erreicht
    //    hat —, fängt ICE nie an zu prüfen, also kommt auch nie ein `failed`. Die PC
    //    steht für immer in `new`, hier hieße es für immer „läuft schon einer", und
    //    weil dieser Zweig VOR dem Hochzählen abbiegt, käme nicht einmal der Notweg.
    //    Zwei eigene Geräte glichen sich nie wieder ab, und nichts zeigte es an
    //    (**S6**, **P14**). Darum hier eine Frist — danach fällt der Versuch durch,
    //    und der Abbau in `startWebRTC` räumt die hängende PC weg.
    const cs = link.pc?.connectionState;
    const wartetZuLang = Date.now() - (link.handshakeAt ?? 0) >= HANDSHAKE_STALL_MS;
    if (cs === "connecting" || (cs === "new" && !wartetZuLang)) { this.armRetry(link); return; }
    link.attempts = (link.attempts ?? 0) + 1;
    if (this.amInitiator(link)) void this.startWebRTC(link, true);
    if (link.state !== "connected" && (link.attempts ?? 0) >= RELAY_AFTER_ATTEMPTS) {
      this.markRelay(link);
    }
    this.armRetry(link);
  }

  private armRetry(link: PeerLink): void {
    if (link.retryTimer) clearTimeout(link.retryTimer);
    link.retryTimer = setTimeout(() => {
      link.retryTimer = undefined;
      if (link.peerPresent && (!link.channel || link.channel.readyState !== "open")) {
        this.attemptDirect(link);
      }
    }, DIRECT_RETRY_INTERVAL_MS);
  }

  private markRelay(link: PeerLink): void {
    if (!link.peerPresent) { link.state = "offline"; return; }
    const wasReachable = link.state === "relay";
    link.state = "relay";
    // Erst-Übergang in den Notweg → wie ein frischer Kanal: Outbox + Snapshot
    // nachreichen, damit der direkt unerreichbare Peer den Rückstand bekommt.
    if (!wasReachable) {
      logDiag("sync", "fallback to notweg", `peer=${diagShortId(link.peerId)}`); // 564b
      this.cb.onPeerReachable(link.peerId);
    }
  }

  private clearRetry(link: PeerLink): void {
    if (link.retryTimer) { clearTimeout(link.retryTimer); link.retryTimer = undefined; }
  }


  // ── Abbau ─────────────────────────────────────────────────────────────────────

  /** Nur die WebRTC-Peer-Verbindung abreißen, WS bleibt (wartet auf neuen Peer). */
  private teardownPeer(link: PeerLink): void {
    // 1667: Hochzählen VOR dem Abräumen — ein `startWebRTC`, das gerade in seinen
    // `await`s steht, hat hier noch nichts eingetragen, das wir schließen könnten.
    // Der Zählerstand ist das Einzige, woran er hinterher merkt, dass er zu spät
    // kommt; ohne ihn legte er seine PC danach an und niemand räumte sie je weg.
    link.gen = (link.gen ?? 0) + 1;
    link.handshakeAt = undefined;
    if (link.channel) { try { link.channel.close(); } catch {} link.channel = null; }
    if (link.pc) { try { link.pc.close(); } catch {} link.pc = null; }
    link.pendingIce = undefined;
    // Halbfertige Stücke verwerfen — der Sender schickt nach Reconnect erneut.
    link.chunkBuf = undefined;
  }

  /** Kompletten Link abbauen (Peer weggefallen / stop). 740: den Paar-Room von der
   *  gemeinsamen Leitung abmelden (schließt die Leitung nur, wenn es der letzte
   *  Room war — die übrigen Chat-/Sync-Rooms bleiben unberührt). */
  private teardownLink(link: PeerLink, full: boolean): void {
    link.destroyed = full;
    this.clearRetry(link);
    this.teardownPeer(link);
    if (link.roomId) this.mux.leaveRoom(link.roomId);
    this.setPresent(link, false);
    link.state = "offline";
  }

  // ── Paar-Raum-ID ────────────────────────────────────────────────────────────

  /**
   * Stabile Paar-Raum-ID für (eigenes Gerät, Peer): SHA-256 über den
   * channel-gebundenen, sortierten Paar-Schlüssel → base64url, gekürzt. Beide
   * Geräte rechnen denselben Wert; der Server sieht nur einen opaken Hash (kein
   * Geräte-Wissen). Präfix `dsrtc:` trägt keinen Sonder-Präfix → Server-Limit 2.
   */
  private async pairRoom(peerId: string): Promise<string> {
    const cached = this.roomCache.get(peerId);
    if (cached) return cached;
    const own = this.ownDeviceId ?? "";
    const pair = [own, peerId].sort().join("|");
    const material = `${this.channelId}|${pair}`;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(material));
    const room = `${this.roomPrefix}${base64UrlNoPad(new Uint8Array(digest)).slice(0, 32)}`;
    this.roomCache.set(peerId, room);
    return room;
  }
}

function base64UrlNoPad(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
