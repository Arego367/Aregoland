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

const SIGNALING_URL =
  (import.meta as any).env?.VITE_SIGNALING_URL ??
  `${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}/ws-signal`;

// Gleiche Liveness-/Reconnect-Parameter wie p2p-manager (455 / Backoff).
const HEARTBEAT_INTERVAL_MS = 15_000;
const PONG_TIMEOUT_MS = 5_000;
const RECONNECT_DELAYS_MS = [1_000, 2_000, 5_000, 15_000, 30_000] as const;
// 740: Auftau-Sweep entzerren (wie p2p-manager) — nudgeAll prüft alle Paar-Raum-
// Sockets; ohne Staffelung feuern sie zusammen mit den Chat-Room-Sockets des
// p2p-manager im selben Moment (Verbindungs-Sturm beim App-Aufwachen).
const SWEEP_STAGGER_STEP_MS = 150;
const SWEEP_STAGGER_MAX_MS = 2_500;

/** 740: Backoff-Stufe entzerren — halb fest, halb zufällig (Anti-Gleichtakt).
 *  Lokale Kopie statt Import aus p2p-manager: der darf hier nur lazy geladen
 *  werden (import.meta.env bräche die tsx-Smoke-Tests). */
function jitteredDelay(baseMs: number): number {
  return baseMs / 2 + Math.random() * (baseMs / 2);
}
// Direkter Verbindungsversuch: solange der Peer im Paar-Raum online ist und kein
// Kanal steht, wird er regelmäßig (neu) versucht — so kommt die Leitung nach einem
// transienten ICE-Verlust wieder hoch UND ein Notweg-Link upgradet zurück auf
// direkt, sobald das Netz (NAT) sich bessert. Kein einmaliger Watchdog.
const DIRECT_RETRY_INTERVAL_MS = 10_000;
// Erst nach so vielen erfolglosen direkten Versuchen (≈ Versuche × Intervall) darf
// der Live-Notweg (Server-Relay) zum SENDEN benutzt werden — vorher wartet die
// Outbox. Verhindert, dass der Server vor einem echten P2P-Scheitern berührt wird.
const RELAY_AFTER_ATTEMPTS = 2;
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
  ws: WebSocket | null;
  pc: RTCPeerConnection | null;
  channel: RTCDataChannel | null;
  state: MeshPeerState;
  /** Peer ist im Paar-Raum anwesend (online) — aus joined.peers / peer_joined. */
  peerPresent: boolean;
  destroyed: boolean;
  reconnectAttempts: number;
  reconnectTimer?: ReturnType<typeof setTimeout>;
  heartbeatTimer?: ReturnType<typeof setInterval>;
  pongTimer?: ReturnType<typeof setTimeout>;
  pongPending?: boolean;
  /** Periodischer direkter Verbindungsversuch (solange Peer present, kein Kanal). */
  retryTimer?: ReturnType<typeof setTimeout>;
  /** 740: anstehende, gestaffelte Sweep-Probe aus nudgeAll (Dedupe bei dicht
   *  aufeinanderfolgenden Lifecycle-Ereignissen). */
  sweepTimer?: ReturnType<typeof setTimeout>;
  /** Anzahl erfolgloser direkter Versuche seit dem letzten offenen Kanal. */
  attempts?: number;
  /** Trickle-ICE-Puffer (vor setRemoteDescription eingetroffene Kandidaten). */
  pendingIce?: RTCIceCandidateInit[];
  /** Reassembly-Puffer für gestückelte Frames (Frame-ID → Teile). */
  chunkBuf?: Map<string, { parts: (string | undefined)[]; got: number; n: number }>;
}

export interface DeviceSyncMeshCallbacks {
  /** Ein (noch verschlüsselter) Frame-String ist von einem Peer eingetroffen. */
  onFrame: (raw: string, fromPeer: string) => void;
  /** Ein Peer ist frisch ERREICHBAR geworden — entweder der direkte DataChannel
   *  ging auf, ODER er fiel auf den Live-Notweg zurück (online, aber direkt
   *  unerreichbar). In beiden Fällen: Outbox nachreichen + Snapshot anfordern. */
  onPeerReachable: (peerId: string) => void;
}

export class DeviceSyncMesh {
  private links = new Map<string, PeerLink>();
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

  /** Anzahl Peers, die direkt ODER über den Notweg gerade erreichbar sind. */
  reachablePeerCount(): number {
    let n = 0;
    for (const link of this.links.values())
      if (link.state === "connected" || link.state === "relay") n++;
    return n;
  }

  /** IDs aller gerade erreichbaren Peers (direkter Kanal ODER Notweg) — 607g. */
  reachablePeerIds(): string[] {
    const ids: string[] = [];
    for (const [peerId, link] of this.links)
      if (link.state === "connected" || link.state === "relay") ids.push(peerId);
    return ids;
  }

  /** Ist ein bestimmtes Peer-Gerät gerade erreichbar (direkter Kanal ODER Notweg)? */
  isReachable(peerId: string): boolean {
    const link = this.links.get(peerId);
    return !!link && (link.state === "connected" || link.state === "relay");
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
    // sonst kann ein gleichzeitiger setPeers-Aufruf (rememberDevice + seedKnownDevices
    // beim Start) denselben Peer doppelt anlegen → zwei WS in denselben Paar-Raum →
    // Server-Limit 2 → der echte Peer wird mit „Room full" abgewiesen.
    const toBoot: PeerLink[] = [];
    for (const peerId of wanted) {
      if (this.links.has(peerId)) continue;
      const link: PeerLink = {
        peerId,
        roomId: "",
        ws: null,
        pc: null,
        channel: null,
        state: "offline",
        peerPresent: false,
        destroyed: false,
        reconnectAttempts: 0,
      };
      this.links.set(peerId, link); // synchrone Reservierung
      toBoot.push(link);
    }
    // Paar-Raum-ID auflösen (SHA-256) und WS starten — die Reservierung steht schon.
    for (const link of toBoot) {
      if (link.destroyed || this.stopped) continue;
      link.roomId = await this.pairRoom(link.peerId);
      if (link.destroyed || this.stopped) continue;
      this.bootWs(link);
    }
  }

  /**
   * Einen Frame an ALLE eigenen Geräte schicken (Broadcast). Pro Peer: über den
   * offenen DataChannel, sonst — falls der Peer online aber direkt unerreichbar
   * ist (Notweg) — über den Paar-Raum-Relay. Offline-Peers werden übersprungen
   * (die Outbox hält das Ereignis lokal).
   */
  broadcast(raw: string): void {
    for (const link of this.links.values()) this.sendOnLink(link, raw);
  }

  /** Einen Frame gezielt an EIN Gerät schicken (z.B. Snapshot-Antwort / Ack). */
  sendTo(peerId: string, raw: string): void {
    const link = this.links.get(peerId);
    if (link) this.sendOnLink(link, raw);
  }

  /** Tote/eingefrorene Paar-Raum-Sockets sofort neu aufbauen (App-Vordergrund /
   *  Netz-Wiederkehr). Spiegelt p2p-manager.reconnectStale(), inkl. dessen
   *  Staffelung (740): der i-te Link startet um i·Schritt (+ Zufall) versetzt,
   *  damit Mesh- und Chat-Room-Sockets beim Auftauen nicht als Sturm feuern.
   *  Auch der ERSTE Link bekommt einen kleinen Zufalls-Versatz — der Chat-Sweep
   *  des p2p-manager startet auf demselben Ereignis, sein erster Room bleibt so
   *  allein sofort dran. */
  nudgeAll(): void {
    if (this.stopped) return;
    let i = 0;
    for (const link of this.links.values()) {
      const delay = Math.min(i * SWEEP_STAGGER_STEP_MS, SWEEP_STAGGER_MAX_MS) + Math.random() * 150;
      i++;
      if (link.sweepTimer) continue; // Sweep für diesen Link steht schon an
      link.sweepTimer = setTimeout(() => {
        link.sweepTimer = undefined;
        this.nudgeLink(link);
      }, delay);
    }
  }

  /** Einen einzelnen Link proben bzw. neu aufbauen (der eigentliche Kern von
   *  nudgeAll vor der 740-Staffelung). */
  private nudgeLink(link: PeerLink): void {
    if (this.stopped || link.destroyed) return;
    const rs = link.ws?.readyState;
    if (rs === WebSocket.OPEN) {
      this.probe(link);
      // Steht die WS, aber der direkte Kanal nicht (z.B. Leitung im Notweg) und der
      // Peer ist online → sofort einen frischen direkten Versuch (statt bis zum
      // nächsten 10-s-Takt zu warten); upgradet einen Notweg-Link zügig zurück.
      if (link.peerPresent && (!link.channel || link.channel.readyState !== "open")) {
        this.attemptDirect(link);
      }
    } else if (rs === undefined || rs === WebSocket.CLOSING || rs === WebSocket.CLOSED) {
      clearTimeout(link.reconnectTimer);
      link.reconnectTimer = undefined;
      link.reconnectAttempts = 0;
      link.ws = null;
      this.bootWs(link);
    }
  }

  // ── Transport-Auswahl ──────────────────────────────────────────────────────

  /** Einen (schon verschlüsselten) Frame senden — bei Überlänge gestückelt. */
  private sendOnLink(link: PeerLink, raw: string): void {
    if (raw.length <= CHUNK_SIZE) {
      this.emitFrame(link, raw);
      return;
    }
    // Großer Frame (Snapshot): stückeln und mit Backpressure rausschieben, damit
    // der DataChannel-Sendepuffer nicht überläuft (fire-and-forget wie der Aufrufer).
    const id = crypto.randomUUID();
    const total = Math.ceil(raw.length / CHUNK_SIZE);
    void this.sendChunks(link, id, raw, total);
  }

  private async sendChunks(link: PeerLink, id: string, raw: string, total: number): Promise<void> {
    for (let i = 0; i < total; i++) {
      if (link.destroyed) return;
      await this.waitForChannelDrain(link);
      const d = raw.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
      const frame: ChunkFrame = { __dsc: id, i, n: total, d };
      this.emitFrame(link, JSON.stringify(frame));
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
  private emitFrame(link: PeerLink, frame: string): void {
    if (link.channel && link.channel.readyState === "open") {
      try {
        link.channel.send(frame);
        return;
      } catch {
        /* Kanal kippt → ggf. Notweg unten */
      }
    }
    // Direkt nicht möglich. Nur wenn der Peer online ist UND der direkte Pfad als
    // gescheitert gilt (Notweg-Zustand), über den Server-Relay gezielt durchreichen.
    if (link.state === "relay" && link.peerPresent && link.ws?.readyState === WebSocket.OPEN) {
      try {
        link.ws.send(JSON.stringify({ _dsrelay: frame }));
        logDiag("sync", "notweg relay", `peer=${diagShortId(link.peerId)}`); // 564b
      } catch {
        /* best-effort */
      }
    }
    // Sonst: Peer offline / Kanal noch im Aufbau → nichts senden, Outbox wartet.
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
    if (chunk.n <= 0 || chunk.n > MAX_CHUNKS || chunk.i < 0 || chunk.i >= chunk.n) return;
    const buf = (link.chunkBuf ??= new Map());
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
      entry = { parts: new Array(chunk.n), got: 0, n: chunk.n };
      buf.set(chunk.__dsc, entry);
    }
    if (entry.parts[chunk.i] === undefined) {
      entry.parts[chunk.i] = chunk.d;
      entry.got++;
    }
    if (entry.got === entry.n) {
      buf.delete(chunk.__dsc);
      this.cb.onFrame(entry.parts.join(""), link.peerId);
    }
  }

  // ── Paar-Raum-Signaling ─────────────────────────────────────────────────────

  private bootWs(link: PeerLink): void {
    if (this.stopped || link.destroyed) return;
    let ws: WebSocket;
    try {
      ws = new WebSocket(SIGNALING_URL);
    } catch {
      this.scheduleReconnect(link);
      return;
    }
    link.ws = ws;

    ws.onopen = () => {
      if (this.stopped || link.destroyed) {
        try { ws.close(); } catch {}
        return;
      }
      link.reconnectAttempts = 0;
      ws.send(JSON.stringify({ type: "join", roomId: link.roomId }));
      this.startHeartbeat(link);
    };

    ws.onmessage = (msg) => {
      void this.onSignal(link, msg);
    };

    ws.onerror = () => {
      try { ws.close(); } catch {}
    };

    ws.onclose = () => {
      if (link.destroyed) return;
      this.stopHeartbeat(link);
      this.teardownPeer(link);
      link.peerPresent = false;
      if (link.state !== "relay") link.state = "offline";
      this.scheduleReconnect(link);
    };
  }

  private async onSignal(link: PeerLink, msg: MessageEvent): Promise<void> {
    if (link.destroyed) return;
    let parsed: any;
    try { parsed = JSON.parse(typeof msg.data === "string" ? msg.data : ""); } catch { return; }
    if (!parsed || typeof parsed !== "object") return;

    if (parsed.type === "pong") { this.notePong(link); return; }

    // Live-Notweg-Frame eines Peers (er erreicht uns direkt nicht) → wie ein
    // DataChannel-Frame behandeln (inkl. Stück-Zusammensetzung).
    if (typeof parsed._dsrelay === "string") {
      this.receiveFrame(link, parsed._dsrelay);
      return;
    }

    if (parsed.type === "joined") {
      // Peer schon im Raum (peers>=2) → anwesend; der Initiator (deterministisch)
      // baut auf, der andere wartet auf den Offer.
      if (typeof parsed.peers === "number" && parsed.peers >= 2) this.onPeerPresent(link);
      return;
    }

    if (parsed.type === "peer_joined") {
      // Ein Peer ist (wieder) beigetreten → anwesend, Aufbau anstoßen.
      this.onPeerPresent(link);
      return;
    }

    if (parsed.type === "peer_left") {
      link.peerPresent = false;
      link.attempts = 0;
      this.teardownPeer(link);
      link.state = "offline";
      this.clearRetry(link);
      return;
    }

    if (parsed.type === "offer") {
      // Offer empfangen → als Responder beantworten (auch falls wir uns selbst für
      // den Initiator hielten — letzter Offer gewinnt, kein Deadlock).
      link.peerPresent = true;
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

  private async startWebRTC(link: PeerLink, isInitiator: boolean, offerMsg?: any): Promise<void> {
    this.teardownPeer(link);
    let pc: RTCPeerConnection;
    try {
      // p2p-manager NUR lazy laden (Laufzeit, im Browser) — ein statischer Import
      // zöge die WebRTC-Schicht in den Modul-Ladepfad von device-sync und würde
      // Nicht-Vite-Umgebungen (tsx-Smoke-Tests) an `import.meta.env` scheitern.
      const { buildIceServers } = await import("@/app/lib/p2p-manager");
      const iceServers = await buildIceServers();
      pc = new RTCPeerConnection({ iceServers });
    } catch {
      this.armRetry(link);
      return;
    }
    link.pc = pc;

    pc.onicecandidate = ({ candidate }) => {
      if (candidate?.type === "relay")
        logDiag("connection", "ICE relay (TURN-Notweg)", `peer=${diagShortId(link.peerId)}`); // 564b
      if (candidate && link.ws?.readyState === WebSocket.OPEN)
        link.ws.send(JSON.stringify({ type: "ice", candidate }));
    };

    pc.onconnectionstatechange = () => {
      if (link.destroyed) return;
      const s = pc.connectionState;
      if (s === "connected") {
        link.reconnectAttempts = 0;
        // Den finalen Zustand setzt das DataChannel-onopen (erst dann kann gesendet
        // werden) — hier nichts tun.
      }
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

    pc.ondatachannel = ({ channel }) => this.bindChannel(link, channel);

    try {
      if (isInitiator) {
        const ch = pc.createDataChannel("dsync", { ordered: true });
        this.bindChannel(link, ch);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        link.ws?.send(JSON.stringify({ type: "offer", sdp: offer.sdp }));
      } else if (offerMsg) {
        await pc.setRemoteDescription({ type: "offer", sdp: offerMsg.sdp });
        await this.flushPendingIce(link);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        link.ws?.send(JSON.stringify({ type: "answer", sdp: answer.sdp }));
      }
    } catch {
      this.teardownPeer(link);
      if (link.peerPresent) this.armRetry(link);
    }
  }

  private bindChannel(link: PeerLink, channel: RTCDataChannel): void {
    link.channel = channel;
    channel.onopen = () => {
      if (link.destroyed) return;
      link.state = "connected";
      link.attempts = 0;
      this.clearRetry(link);
      logDiag("sync", "direct channel open", `peer=${diagShortId(link.peerId)}`); // 564b
      this.cb.onPeerReachable(link.peerId);
    };
    channel.onmessage = (ev) => {
      if (link.destroyed) return;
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
    link.peerPresent = true;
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
    // Läuft schon ein Handshake (PC im Aufbau)? Nicht neu aufbauen — sonst verwirft
    // `teardownPeer` in startWebRTC eine in-flight-Aushandlung und die Runde
    // verfällt (doppelter Offer). Den nächsten Takt einplanen und abwarten;
    // hängt der Aufbau, eskaliert er ohnehin auf `failed` → Neuversuch.
    const cs = link.pc?.connectionState;
    if (cs === "new" || cs === "connecting") { this.armRetry(link); return; }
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

  // ── Liveness-Heartbeat (wie p2p-manager 455) ──────────────────────────────────

  private startHeartbeat(link: PeerLink): void {
    this.stopHeartbeat(link);
    link.heartbeatTimer = setInterval(() => this.probe(link), HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(link: PeerLink): void {
    if (link.heartbeatTimer) { clearInterval(link.heartbeatTimer); link.heartbeatTimer = undefined; }
    if (link.pongTimer) { clearTimeout(link.pongTimer); link.pongTimer = undefined; }
    link.pongPending = false;
  }

  private probe(link: PeerLink): void {
    if (link.destroyed || !link.ws || link.ws.readyState !== WebSocket.OPEN) return;
    if (link.pongPending) return;
    link.pongPending = true;
    clearTimeout(link.pongTimer);
    link.pongTimer = setTimeout(() => {
      if (!link.destroyed && link.pongPending) this.killAndReconnect(link);
    }, PONG_TIMEOUT_MS);
    try { link.ws.send(JSON.stringify({ type: "ping" })); }
    catch { this.killAndReconnect(link); }
  }

  private notePong(link: PeerLink): void {
    link.pongPending = false;
    if (link.pongTimer) { clearTimeout(link.pongTimer); link.pongTimer = undefined; }
  }

  private killAndReconnect(link: PeerLink): void {
    if (link.destroyed) return;
    this.stopHeartbeat(link);
    this.clearRetry(link);
    const old = link.ws;
    if (old) {
      old.onopen = old.onmessage = old.onerror = old.onclose = null;
      try { old.close(); } catch {}
    }
    link.ws = null;
    this.teardownPeer(link);
    link.peerPresent = false;
    if (link.state !== "relay") link.state = "offline";
    clearTimeout(link.reconnectTimer);
    link.reconnectTimer = undefined;
    link.reconnectAttempts = 0;
    this.bootWs(link);
  }

  private scheduleReconnect(link: PeerLink): void {
    if (this.stopped || link.destroyed) return;
    // 740: mit Jitter — gemeinsam weggebrochene Sockets nicht im Gleichtakt zurück.
    const delay = jitteredDelay(RECONNECT_DELAYS_MS[Math.min(link.reconnectAttempts, RECONNECT_DELAYS_MS.length - 1)]);
    link.reconnectAttempts++;
    link.reconnectTimer = setTimeout(() => {
      if (this.stopped || link.destroyed) return;
      link.ws = null;
      this.bootWs(link);
    }, delay);
  }

  // ── Abbau ─────────────────────────────────────────────────────────────────────

  /** Nur die WebRTC-Peer-Verbindung abreißen, WS bleibt (wartet auf neuen Peer). */
  private teardownPeer(link: PeerLink): void {
    if (link.channel) { try { link.channel.close(); } catch {} link.channel = null; }
    if (link.pc) { try { link.pc.close(); } catch {} link.pc = null; }
    link.pendingIce = undefined;
    // Halbfertige Stücke verwerfen — der Sender schickt nach Reconnect erneut.
    link.chunkBuf = undefined;
  }

  /** Komplette Leitung abbauen (Peer weggefallen / stop). */
  private teardownLink(link: PeerLink, full: boolean): void {
    link.destroyed = full;
    this.stopHeartbeat(link);
    this.clearRetry(link);
    if (link.sweepTimer) { clearTimeout(link.sweepTimer); link.sweepTimer = undefined; } // 740
    if (link.reconnectTimer) { clearTimeout(link.reconnectTimer); link.reconnectTimer = undefined; }
    this.teardownPeer(link);
    if (link.ws) {
      try { link.ws.close(); } catch {}
      link.ws = null;
    }
    link.peerPresent = false;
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
