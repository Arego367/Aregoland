/**
 * Inbox-Relay — reine Server-Vermittlung an `inbox:<targetId>`, KEIN Speicher.
 *
 * Schickt EINE typisierte Nachricht über den Signaling-Relay an die Inbox eines
 * Ziel-Geräts. Der Server leitet sie nur an gerade online-Geräte weiter (+ Multi-
 * Device-Fallback) und löst beim offline-Ziel einen INHALTSLOSEN Weck-Ruf aus
 * (wakeupTargetDevices) — er puffert nichts. Mehrere Sende-Versuche über ~9 s
 * fangen ein kurzes Verbindungs-Loch des Ziels ab; die DAUERHAFTE Zustellung über
 * lange Offline-Zeiten leisten die jeweiligen Hold-und-Pull-Treiber (Kontakt-
 * Widerrufe 454cx, Verwalter→Kind-Zustellungen 483h) plus der Empfänger-Pull.
 *
 * Eigenes Mini-Modul (statt in contact-grants.ts), damit sowohl `contact-grants.ts`
 * als auch `guardian-delivery-outbox.ts` es nutzen können, ohne sich gegenseitig
 * zu importieren (Zyklus-frei).
 *
 * 7184: no liveness check here on purpose. The line is not kept: it closes 1.5 s
 * after its last send (10.5 s at most), before a silent one could be told dead.
 */

import { signalingWsUrl } from "@/app/lib/server-base";

/**
 * Schickt EINE Nachricht an `inbox:<targetId>` (best-effort, ein paar Wiederholungen).
 *
 * `onFirstSend` (optional) feuert EINMAL, sobald die erste Wiederholung tatsächlich
 * über die offene WS rausging — verankert an `ws.onopen`, nicht an der Aufruf-Zeit.
 * Damit kann ein Aufrufer eine Folge-Aktion (z.B. einen Reload) zuverlässig erst
 * NACH dem echten Versand auslösen, statt eine WS-Öffnungszeit zu raten (602).
 */
export function relayToInbox(
  targetId: string,
  message: Record<string, unknown>,
  onFirstSend?: () => void,
  opts: { once?: boolean } = {},
): void {
  if (!targetId) return;
  if (typeof WebSocket === "undefined" || typeof location === "undefined") return;
  try {
    const ws = new WebSocket(signalingWsUrl());
    const text = JSON.stringify(message);
    // 1824i: `once` schickt GENAU EINMAL. Die Wiederholungen unten sind für
    // Nachrichten gebaut, die keinen zweiten Anlauf haben; wo der Absender die
    // Sache ohnehin erneut versucht (Quittung der Kind→Verwalter-Bridge), wären
    // sie ein zweiter Wiederversuch neben dem gebauten und damit genau das
    // Muster, das dort keiner sehen soll.
    const delays = opts.once ? [0] : [0, 1500, 4000, 9000];
    const timers: ReturnType<typeof setTimeout>[] = [];
    let firstSent = false;
    const send = () => {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(text);
          if (!firstSent) { firstSent = true; onFirstSend?.(); }
        }
      } catch { /* ignore */ }
    };
    // 2943 (G LOW 9): a socket that never opens (captive portal, dead
    // network) was never closed — it hung in CONNECTING. Close it after 10 s.
    const connectTimer = setTimeout(() => {
      if (ws.readyState === WebSocket.CONNECTING) { try { ws.close(); } catch { /* ignore */ } }
    }, 10_000);
    ws.onclose = () => {
      clearTimeout(connectTimer);
      for (const t of timers) clearTimeout(t);
    };
    ws.onopen = () => {
      clearTimeout(connectTimer);
      try { ws.send(JSON.stringify({ type: "join", roomId: `inbox:${targetId}` })); } catch { /* ignore */ }
      for (const d of delays) timers.push(setTimeout(send, d));
      timers.push(setTimeout(() => { try { ws.close(); } catch { /* ignore */ } }, delays[delays.length - 1] + 1500));
    };
    // 2943 (G LOW 9): server replies (`joined`, `error`, relayed frames) are
    // read and deliberately dropped. This is fire-and-forget: nothing here can
    // act on a reply, the durable path is the caller's hold-and-pull driver.
    // The wait is bounded by the close timer above (last send + 1.5 s).
    ws.onmessage = () => { /* read and ignored by design */ };
    ws.onerror = () => {
      clearTimeout(connectTimer);
      for (const t of timers) clearTimeout(t);
      try { ws.close(); } catch { /* ignore */ }
    };
  } catch { /* best-effort */ }
}
