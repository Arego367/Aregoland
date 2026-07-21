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
  type ChatMediaOrigin,
} from "@/app/lib/chat-media";

/**
 * `null` heißt „noch nicht da oder nicht hier" — die Bubble zeigt dann einen
 * Platzhalter statt eines toten Bildes.
 */
export function useMediaUrl(msg: {
  mediaId?: string;
  fileData?: string;
  fileMime?: string;
}): string | null {
  const [url, setUrl] = useState<string | null>(null);
  // Nur die Identität des Mediums zählt — `msg` ist bei jedem Render ein neues
  // Objekt und würde den Effekt sonst endlos neu anwerfen.
  const key = msg.mediaId ?? msg.fileData;
  useEffect(() => {
    let alive = true;
    resolveMediaUrl(msg)
      .then((u) => { if (alive) setUrl(u); })
      .catch(() => { if (alive) setUrl(null); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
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
  const mounted = useRef(true);
  const key = msg.mediaId ?? msg.fileData;

  useEffect(() => {
    mounted.current = true;
    setFull(null);
    setPreview(null);
    setLoading(false);
    (async () => {
      if (msg.mediaId) {
        const view = await getChatMediaView(msg.mediaId);
        if (!mounted.current) return;
        setFull(view?.full ?? null);
        setPreview(view?.preview ?? null);
      } else {
        // Bestands-Nachricht mit inline liegenden Bytes — nie reduziert.
        const u = await resolveMediaUrl(msg);
        if (mounted.current) setFull(u);
      }
    })().catch(() => { /* Platzhalter statt totes Bild */ });
    return () => { mounted.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const loadOriginal = useCallback(() => {
    if (!msg.mediaId || loading) return;
    setLoading(true);
    fetchChatMediaOriginal(msg.mediaId, origin)
      .then((u) => { if (mounted.current && u) setFull(u); })
      .catch(() => { /* bleibt beim Spiegelbild */ })
      .finally(() => { if (mounted.current) setLoading(false); });
  }, [msg.mediaId, origin, loading]);

  return { full, preview, loading, loadOriginal };
}
