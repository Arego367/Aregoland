/**
 * Die Bytes einer Chat-Nachricht zum Anzeigen — für 1:1-Chats und Haus-Chats
 * gleichermaßen.
 *
 * Seit der Trennung liegen Bilder, Videos, Sprachnachrichten und Anhänge im
 * Medien-Speicher (`chat-media.ts`) und die Nachricht trägt nur die `mediaId`.
 * Geholt wird erst, wenn die Bubble wirklich gerendert wird — genau das ist der
 * Gewinn: der Verlauf bleibt klein, die Bilder kommen bei Bedarf. Nachrichten
 * aus der Zeit davor (`fileData` inline) deckt `resolveMediaUrl` mit ab.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  resolveMediaUrl,
  getChatMediaView,
  fetchChatMediaOriginal,
  isChatMediaAbsent,
  CHAT_MEDIA_ARRIVED_EVENT,
  type ChatMediaOrigin,
} from "@/app/lib/chat-media";
import { MEDIA_HOLDERS_CHANGED_EVENT } from "@/app/lib/media-holders";
import {
  missingMediaState, retrieveChatMedia, retrieveAttachment, type MissingMediaState,
} from "@/app/lib/media-retrieval";
import { ATTACHMENT_EVENT, getAttachment, hasAttachment, type AttachmentBlob } from "@/app/lib/group-attachments";

/**
 * Zählt hoch, sobald die Bytes GENAU dieses Mediums nachträglich hier ankommen
 * (1830: zurückgeholt oder durch ein Nachsenden gefüllt). Als Abhängigkeit der
 * Lade-Effekte liest eine offene Blase dann neu, statt leer zu bleiben.
 */
function useArrivedTick(mediaId: string | undefined): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!mediaId) return;
    const on = (e: Event) => {
      if ((e as CustomEvent<{ mediaId?: string }>).detail?.mediaId === mediaId) setTick((n) => n + 1);
    };
    window.addEventListener(CHAT_MEDIA_ARRIVED_EVENT, on);
    return () => window.removeEventListener(CHAT_MEDIA_ARRIVED_EVENT, on);
  }, [mediaId]);
  return tick;
}

/**
 * `null` heißt „noch nicht da oder nicht hier" — die Bubble zeigt dann einen
 * Platzhalter statt eines toten Bildes.
 */
export function useMediaUrl(msg: {
  mediaId?: string;
  fileData?: string;
  fileMime?: string;
  fileBlob?: Blob;
}): string | null {
  const [url, setUrl] = useState<string | null>(null);
  // Nur die Identität des Mediums zählt — `msg` ist bei jedem Render ein neues
  // Objekt und würde den Effekt sonst endlos neu anwerfen.
  const key = msg.mediaId ?? msg.fileData;
  const arrived = useArrivedTick(msg.mediaId);
  useEffect(() => {
    let alive = true;
    // 2943 (I LOW 7): a raw blob (no media id yet) gets a fresh object URL per
    // call — this hook made it, so this hook frees it. Media-id URLs are the
    // shared per-medium ones of chat-media.ts and stay.
    let owned: string | null = null;
    resolveMediaUrl(msg)
      .then((u) => {
        if (!msg.mediaId && msg.fileBlob && u?.startsWith("blob:")) owned = u;
        if (alive) setUrl(u);
        else if (owned) { URL.revokeObjectURL(owned); owned = null; }
      })
      .catch(() => { if (alive) setUrl(null); });
    return () => {
      alive = false;
      if (owned) { URL.revokeObjectURL(owned); owned = null; }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, arrived]);
  return url;
}

/** Wie ein Foto/Video der Nachricht diesem Gerät vorliegt (Behalten je Gerät, 851). */
export interface ChatMediaView {
  /** Volloriginal (DataURL) — lokal da ODER nach „Original laden" (nur zur Anzeige). */
  full: string | null;
  /** Spiegelbild (DataURL) — auf einem „nur Vorschau"-Gerät, solange das Original fehlt. */
  preview: string | null;
  /** Das Original wird gerade aus der eigenen Cloud geholt. */
  loading: boolean;
  /** Holt das Volloriginal aus der eigenen Cloud (Cloud-Variante 851ag). */
  loadOriginal: () => void;
}

/**
 * Anzeige-Nahtstelle für Chat-Fotos/-Videos mit „Behalten je Gerät" (851o):
 * liefert Vollbild ODER Spiegelbild und einen `loadOriginal`-Auslöser, der das
 * Volloriginal aus der eigenen Cloud nachlädt (nur zur Anzeige gehalten — das
 * Gerät bleibt ein Vorschau-Gerät). Klappt das Laden nicht (Cloud gerade weg),
 * bleibt es beim Spiegelbild — ausdrücklich in Ordnung (Nutzersache).
 *
 * `origin` sagt, aus welcher Sicherungs-Kategorie das Original kommt: `direct`
 * (1:1-/Gruppen-Chat) oder `space` (Haus-Chat).
 */
export function useChatMediaView(
  msg: { mediaId?: string; fileData?: string; fileMime?: string },
  origin: ChatMediaOrigin,
): ChatMediaView {
  const [full, setFull] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // 2943 (I LOW 7): one token PER LOAD instead of one shared mounted flag —
  // with the shared flag, the cleanup of the old medium and the start of the
  // new one met in the middle, and a late answer for the OLD medium wrote into
  // the new one. `generation` counts the loads; a result only lands when it
  // still belongs to the current one.
  const generation = useRef(0);
  // Object URLs this hook created (cloud original) — freed when replaced/unmounted.
  const ownedUrl = useRef<string | null>(null);
  const key = msg.mediaId ?? msg.fileData;
  const arrived = useArrivedTick(msg.mediaId);

  const releaseOwned = () => {
    if (ownedUrl.current) { try { URL.revokeObjectURL(ownedUrl.current); } catch { /* gone */ } ownedUrl.current = null; }
  };

  useEffect(() => {
    // The counter object itself (not its value) — the cleanup bumps the live
    // counter so a load still in flight sees it is stale.
    const counter = generation;
    const gen = ++counter.current;
    const current = () => counter.current === gen;
    releaseOwned();
    setFull(null);
    setPreview(null);
    setLoading(false);
    (async () => {
      if (msg.mediaId) {
        const view = await getChatMediaView(msg.mediaId);
        if (!current()) return;
        setFull(view?.full ?? null);
        setPreview(view?.preview ?? null);
      } else {
        // Bestands-Nachricht mit inline liegenden Bytes — nie reduziert.
        const u = await resolveMediaUrl(msg);
        // Without a media id a blob: URL is a fresh one made for this call.
        if (!current()) { if (u?.startsWith("blob:")) URL.revokeObjectURL(u); return; }
        if (u?.startsWith("blob:")) ownedUrl.current = u;
        setFull(u);
      }
    })().catch(() => { /* Platzhalter statt totes Bild */ });
    return () => { counter.current++; releaseOwned(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, arrived]);

  const loadOriginal = useCallback(() => {
    if (!msg.mediaId || loading) return;
    const gen = generation.current;
    setLoading(true);
    fetchChatMediaOriginal(msg.mediaId, origin)
      .then((u) => {
        if (generation.current !== gen) { if (u?.startsWith("blob:")) URL.revokeObjectURL(u); return; }
        if (!u) return;
        releaseOwned();
        if (u.startsWith("blob:")) ownedUrl.current = u;
        setFull(u);
      })
      .catch(() => { /* bleibt beim Spiegelbild */ })
      .finally(() => { if (generation.current === gen) setLoading(false); });
  }, [msg.mediaId, origin, loading]);

  return { full, preview, loading, loadOriginal };
}

// ── Bytes fehlen hier (1830, Rückholweg ohne Nest) ───────────────────────────

/** Neu nachsehen, ob ein meldendes Gerät erreichbar geworden ist. */
const MISSING_RECHECK_MS = 4_000;

export interface MissingMediaView {
  /** `checking`: noch nicht nachgesehen · `absent`: hier liegt nichts · `present`: liegt da (Blase zeigt es). */
  phase: "checking" | "absent" | "present";
  state: MissingMediaState;
  /** Holen läuft. */
  busy: boolean;
  /** Das letzte Holen kam ohne Bytes zurück. */
  failed: boolean;
  /** Holt die Bytes von einem eigenen Gerät — eine Runde, auf Antippen (`reachable` und `ask`). */
  fetch: () => void;
}

/**
 * Anzeige-Nahtstelle für eine Blase, deren Bytes auf diesem Gerät gar nicht
 * liegen: sagt, welches eigene Gerät sie meldet und ob es gerade erreichbar ist,
 * und holt sie auf Antippen. Neu nachgesehen wird im 4-s-Takt und bei jeder
 * Änderung des Halter-Topfs — der Takt ändert nur, was sich geändert hat.
 *
 * Gefragt wird NUR auf Antippen. Der Takt liest den Halter-Topf und die
 * Erreichbarkeit, beides steht ohnehin im Gerät; eine Runde über die Mesh
 * (`fetch`) löst allein der Mensch aus — sonst fragte jede bytelose Blase alle
 * vier Sekunden jedes eigene Gerät (P10).
 */
export function useMissingMedia(
  msg: { mediaId?: string; type?: string },
  origin: ChatMediaOrigin,
): MissingMediaView {
  const mediaId = msg.mediaId;
  const arrived = useArrivedTick(mediaId);
  return useMissingHeldMedia(mediaId, arrived, {
    isAbsent: (id) => isChatMediaAbsent(id),
    retrieve: (id) => retrieveChatMedia({ mediaId: id, type: msg.type, origin }),
  });
}

/**
 * Dasselbe für einen Anhang an einem Kreis-Eintrag oder einer Freigabe-Aufgabe
 * (`group-attachments.ts`, 1759). Derselbe Halter-Topf, dieselbe Runde, nur die
 * Ablage ist eine andere. `groupId`/`scope` kommen vom Eintrag, den die Stelle
 * zeigt — dorthin gehört der geholte Anhang.
 */
export function useMissingAttachment(att: {
  attachmentId: string;
  groupId: string;
  scope?: AttachmentBlob["scope"];
}): MissingMediaView {
  const arrived = useEventTick(ATTACHMENT_EVENT);
  return useMissingHeldMedia(att.attachmentId, arrived, {
    isAbsent: async (id) => !(await hasAttachment(id)),
    retrieve: (id) => retrieveAttachment({ attachmentId: id, groupId: att.groupId, scope: att.scope }),
  });
}

/**
 * Die Bytes eines Anhangs aus dem Anhang-Speicher, zum Anzeigen. `checked`
 * heißt: nachgesehen — erst dann darf eine Stelle ohne `url` sagen, dass er
 * hier nicht liegt (0.1.69). Kommt er nachträglich an (Fächern, Rückholen),
 * liest die Stelle neu; das vorige Ergebnis bleibt bis dahin stehen.
 */
export function useAttachmentDataUrl(attachmentId: string | undefined): { url: string | null; checked: boolean } {
  const arrived = useEventTick(ATTACHMENT_EVENT);
  const [read, setRead] = useState<{ id: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!attachmentId) return;
    let alive = true;
    getAttachment(attachmentId)
      .then((blob) => { if (alive) setRead({ id: attachmentId, url: blob?.dataUrl ?? null }); })
      .catch(() => { if (alive) setRead({ id: attachmentId, url: null }); });
    return () => { alive = false; };
  }, [attachmentId, arrived]);
  const mine = read && read.id === attachmentId ? read : null;
  return { url: mine?.url ?? null, checked: mine !== null };
}

/** Zählt bei jedem Feuern des Ereignisses hoch (der Anhang-Speicher sagt nicht, welcher). */
function useEventTick(type: string): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const on = () => setTick((n) => n + 1);
    window.addEventListener(type, on);
    return () => window.removeEventListener(type, on);
  }, [type]);
  return tick;
}

/** Der gemeinsame Kern beider Stellen: nachsehen, Zustand halten, auf Antippen holen. */
function useMissingHeldMedia(
  mediaId: string | undefined,
  arrived: number,
  store: { isAbsent: (id: string) => Promise<boolean>; retrieve: (id: string) => Promise<boolean> },
): MissingMediaView {
  const [phase, setPhase] = useState<MissingMediaView["phase"]>("checking");
  const [state, setState] = useState<MissingMediaState>({ kind: "none" });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(true);
  // Die Speicher-Zugriffe sind bei jedem Render neue Funktionen — gelesen wird
  // die jüngste, ohne dass sie die Effekte neu anwirft.
  const storeRef = useRef(store);
  storeRef.current = store;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!mediaId) return;
    let alive = true;
    setPhase("checking");
    // Der Zustand steht fest, BEVOR die Stelle „fehlt" sagt — sonst stünde für
    // einen Takt der Satz des letzten Zustands da und spränge dann um (P13).
    const settle = (absent: boolean) => {
      if (!alive) return;
      if (absent) {
        const next = missingMediaState(mediaId);
        setState((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
      }
      setPhase(absent ? "absent" : "present");
    };
    void storeRef.current.isAbsent(mediaId)
      .then(settle)
      .catch(() => settle(true));
    return () => { alive = false; };
  }, [mediaId, arrived]);

  useEffect(() => {
    if (!mediaId || phase !== "absent") return;
    const recheck = () => {
      const next = missingMediaState(mediaId);
      setState((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    recheck();
    const id = setInterval(recheck, MISSING_RECHECK_MS);
    window.addEventListener(MEDIA_HOLDERS_CHANGED_EVENT, recheck);
    return () => { clearInterval(id); window.removeEventListener(MEDIA_HOLDERS_CHANGED_EVENT, recheck); };
  }, [mediaId, phase]);

  const fetch = useCallback(() => {
    if (!mediaId || busy) return;
    setBusy(true);
    setFailed(false);
    storeRef.current.retrieve(mediaId)
      .then((ok) => { if (mounted.current && !ok) setFailed(true); })
      .catch(() => { if (mounted.current) setFailed(true); })
      .finally(() => { if (mounted.current) setBusy(false); });
  }, [mediaId, busy]);

  return { phase, state, busy, failed, fetch };
}
