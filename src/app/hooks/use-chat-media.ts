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

import { useEffect, useState } from "react";
import { resolveMediaUrl } from "@/app/lib/chat-media";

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
