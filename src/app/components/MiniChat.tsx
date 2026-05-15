/**
 * MiniChat — kompakter Diskussions-Streifen am Fuß einer Container-Bubble (1155d).
 *
 * Re-Use der bestehenden 1:1-P2P-Chat-Infrastruktur: Kommentare wandern als
 * normale Text-Nachrichten in den Verlauf des 1:1-Chats mit dem einzigen
 * weiteren Mitglied, getaggt via `relatedTaskId` + `relatedTaskTitle`. Aus dem
 * Mini-Chat geladen wird `loadHistory(roomId)` und gefiltert auf den Tag.
 *
 * Routing-Modi:
 *   - Genau 1 anderes Mitglied → roomId via `deriveRoomId(me, other)`, voll
 *     funktional (Eingabe + Senden + „Im Chat öffnen"-Link).
 *   - ≥ 2 andere Mitglieder    → Hinweis-Stub ohne Eingabe-Feld
 *     („Mehrere Mitglieder — gemeinsame Diskussion folgt in eigener Welle").
 *     Multi-Party-Chat ist eigene Folge-Welle (CEO 2026-05-15).
 *   - Keine anderen Mitglieder → die Bubble rendert den Mini-Chat erst gar
 *     nicht (Self-Talk vermeiden — Negativ-Liste).
 *
 * Negativ-Liste:
 *   - Keine eigene Persistenz; lebt rein in der `aregoland_msg_<roomId>`-History.
 *   - Keine Lese-Markierung pro Container.
 *   - Kein Pending-/Replay-Queue im v1 (best-effort): bei Offline-Peer bleibt
 *     der Kommentar lokal sichtbar, geht aber nicht später raus.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MessageSquare, Send, ExternalLink, Users2 } from "lucide-react";
import { loadHistory, saveHistory, type StoredMessage } from "@/app/lib/chats";

const HISTORY_EVENT = "aregoland-chat-history-changed";

/** Wird gefeuert, wenn der Mini-Chat eine neue Nachricht in die History schreibt
 *  — damit andere Bubbles mit derselben roomId ihre Liste aktualisieren. */
function dispatchHistoryChanged(roomId: string) {
  window.dispatchEvent(
    new CustomEvent(HISTORY_EVENT, { detail: { roomId } }),
  );
}

interface MiniChatProps {
  /** Identifier des Containers (= TaskList.id bei Listen). Wird als
   *  `relatedTaskId` in die ausgehende Nachricht geschrieben. */
  containerId: string;
  /** Anzeige-Name des Containers — wird in die Pille auf der Gegen-Seite gestempelt. */
  containerTitle: string;
  /**
   * 1:1-Routing-Ziel. Wenn null und nicht stub → Mini-Chat wird nicht gerendert.
   * Im Stub-Modus wird `roomId` ignoriert.
   */
  roomId: string | null;
  /** Die Aregoland-ID des einzigen anderen Mitglieds (1:1-Modus) — wird im
   *  CustomEvent an App.tsx durchgereicht. */
  peerAregolandId: string | null;
  /** ≥2 andere Mitglieder → zeige Hinweis-Stub ohne Eingabe. */
  multiMemberStub: boolean;
  /** Anzeige des einzigen anderen Mitglieds (für Avatar-Initiale im 1:1-Modus). */
  peerName: string | null;
  /** Eigene Aregoland-ID + Anzeigename — für „me"-Markierung der eigenen Kommentare. */
  myAregolandId: string;
  myName: string;
  /** Öffnet den vollen Chat (1:1) — App.tsx wired das. */
  onOpenChat?: () => void;
  /** Wenn gesetzt, scrollt der Mini-Chat auf den passenden Kommentar und
   *  hebt ihn kurz hervor (Deep-Link aus der Hauptchat-Pille). */
  highlightMessageId?: string | null;
  onHighlightConsumed?: () => void;
}

export default function MiniChat({
  containerId,
  containerTitle,
  roomId,
  peerAregolandId,
  multiMemberStub,
  peerName,
  myAregolandId,
  myName,
  onOpenChat,
  highlightMessageId,
  onHighlightConsumed,
}: MiniChatProps) {
  const { t } = useTranslation();
  const [messages, setMessages] = useState<StoredMessage[]>(() =>
    roomId ? loadHistory(roomId) : [],
  );
  const [input, setInput] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const [highlighted, setHighlighted] = useState<string | null>(null);

  // History neu laden, wenn sie sich von außen ändert (eingehende Nachricht,
  // anderer Mini-Chat in derselben roomId, ChatScreen).
  useEffect(() => {
    if (!roomId) return;
    setMessages(loadHistory(roomId));
    const refresh = (e: Event) => {
      const detail = (e as CustomEvent<{ roomId?: string }>).detail;
      if (!detail?.roomId || detail.roomId === roomId) {
        setMessages(loadHistory(roomId));
      }
    };
    window.addEventListener(HISTORY_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(HISTORY_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [roomId]);

  const containerComments = useMemo(
    () => messages.filter((m) => m.relatedTaskId === containerId),
    [messages, containerId],
  );

  // Deep-Link: passenden Kommentar hervorheben + scrollen.
  useEffect(() => {
    if (!highlightMessageId) return;
    const target = containerComments.find((m) => m.id === highlightMessageId);
    if (!target) return;
    setHighlighted(highlightMessageId);
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(
        `[data-mini-chat-msg="${CSS.escape(highlightMessageId)}"]`,
      );
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    const timeout = setTimeout(() => {
      setHighlighted(null);
      onHighlightConsumed?.();
    }, 1800);
    return () => clearTimeout(timeout);
  }, [highlightMessageId, containerComments, onHighlightConsumed]);

  const handleSend = () => {
    const text = input.trim();
    if (!text || !roomId || !peerAregolandId) return;
    const msgId = `tdm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const stored: StoredMessage = {
      id: msgId,
      text,
      sender: "me",
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      status: "sent",
      type: "task_discussion_marker",
      relatedTaskId: containerId,
      relatedTaskTitle: containerTitle,
    };
    const next = [...loadHistory(roomId), stored];
    saveHistory(roomId, next);
    setMessages(next);
    setInput("");
    dispatchHistoryChanged(roomId);
    window.dispatchEvent(
      new CustomEvent("aregoland-send-task-discussion", {
        detail: {
          peerAregolandId,
          msgId,
          text,
          relatedTaskId: containerId,
          relatedTaskTitle: containerTitle,
        },
      }),
    );
    requestAnimationFrame(() => {
      listEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    });
  };

  if (multiMemberStub) {
    return (
      <div className="border-t border-gray-700/60 bg-gray-900/40 px-4 py-3">
        <div className="flex items-center gap-2 text-xs text-gray-400">
          <Users2 size={14} className="text-gray-500 shrink-0" />
          <span className="flex-1">{t("day.miniChatMultiMember")}</span>
        </div>
      </div>
    );
  }

  if (!roomId || !peerAregolandId) return null;

  const count = containerComments.length;
  const recent = containerComments.slice(-3);
  const headerLabel = t("day.miniChatHeader", { count });

  return (
    <div className="border-t border-gray-700/60 bg-gray-900/30 px-3 py-2 space-y-1">
      <div className="flex items-center gap-2 px-1">
        <MessageSquare size={13} className="text-gray-400 shrink-0" />
        <span className="text-xs text-gray-400 flex-1">{headerLabel}</span>
        {count > 0 && onOpenChat && (
          <button
            type="button"
            onClick={onOpenChat}
            className="flex items-center gap-1 text-[11px] text-blue-400 hover:text-blue-300"
          >
            <ExternalLink size={11} />
            <span>{t("day.miniChatOpen")}</span>
          </button>
        )}
      </div>

      {recent.length === 0 ? (
        <div className="px-1 py-1 text-[11px] text-gray-500 italic">
          {t("day.miniChatEmpty")}
        </div>
      ) : (
        <div className="space-y-1">
          {recent.map((m) => {
            const isMe = m.sender === "me";
            const authorName = isMe ? myName || t("day.miniChatYou") : peerName ?? "";
            const initial = (authorName || "?").slice(0, 1).toUpperCase();
            const isHighlighted = highlighted === m.id;
            return (
              <div
                key={m.id}
                data-mini-chat-msg={m.id}
                className={`flex items-start gap-2 px-1 py-1 rounded-md transition-colors ${
                  isHighlighted ? "bg-cyan-900/40" : ""
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full text-[9px] font-bold flex items-center justify-center shrink-0 ${
                    isMe
                      ? "bg-blue-700 text-white"
                      : "bg-gray-700 text-gray-200"
                  }`}
                  title={authorName}
                >
                  {initial}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[12px] text-gray-200 truncate">{m.text}</p>
                </div>
                <span className="text-[10px] text-gray-500 shrink-0">{m.timestamp}</span>
              </div>
            );
          })}
          <div ref={listEndRef} />
        </div>
      )}

      <div className="flex items-center gap-2 px-1 pt-1">
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
          placeholder={t("day.miniChatPlaceholder")}
          className="flex-1 bg-gray-800 border border-gray-700 rounded-md px-2 py-1 text-[12px] text-white placeholder:text-gray-500 outline-none focus:border-blue-500"
        />
        <button
          type="button"
          onClick={handleSend}
          disabled={!input.trim()}
          aria-label={t("day.miniChatSend")}
          className="p-1.5 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-white transition-colors"
        >
          <Send size={13} />
        </button>
      </div>
    </div>
  );
}

/** Wird auch von App.tsx beim Empfang einer task_discussion_marker-Nachricht
 *  aufgerufen (oder vom ChatScreen beim Speichern eigener), damit
 *  bereits gerenderte Mini-Chats ihre Liste aktualisieren. */
export { dispatchHistoryChanged };
