/**
 * MiniChat — kompakter Diskussions-Streifen am Fuß einer Container-Bubble (1155d/1160b).
 *
 * Routing-Modi:
 *   - Genau 1 anderes Mitglied → 1:1-Modus. Kommentare wandern als normale
 *     Text-Nachrichten in den Verlauf des 1:1-Chats mit dem einzigen weiteren
 *     Mitglied, getaggt via `relatedTaskId` + `relatedTaskTitle`.
 *   - ≥ 2 andere Mitglieder + passender Raum-Chat gefunden → Space-Modus
 *     (1160b). Kommentare wandern in den Raum-Chat des recyclten Raums mit
 *     denselben Tag-Feldern. Pille im Raum-Chat-Verlauf wie im Hauptchat.
 *   - ≥ 2 andere Mitglieder + kein passender Raum → Empty-State mit Button
 *     „Gruppen-Chat anlegen". Klick erzeugt einen impliziten Raum (1160a) —
 *     kein Auto-Erstellen ohne User-Klick (Aregoland-Filter: User-Klarheit).
 *   - 0 andere Mitglieder → MiniChat wird nicht gerendert (Self-Talk).
 *
 * Re-Use der bestehenden Infrastruktur:
 *   - 1:1 → loadHistory(roomId) aus `chats.ts`, P2P-Sendung über App.tsx.
 *   - Raum → loadSpaceChatMessages(channelId) aus `space-chats.ts`, WS-Sendung
 *     über App.tsx an `space-chat:spaceId:channelId`.
 *
 * Negativ-Liste:
 *   - Keine eigene Persistenz; lebt rein in der jeweiligen Chat-History.
 *   - Keine Lese-Markierung pro Container.
 *   - Kein Pending-/Replay-Queue im v1 (best-effort).
 *   - Im Raum-Modus läuft Real-Time-Empfang nur, wenn die SpacesScreen den
 *     passenden Channel offen hat (bestehende WS-Mechanik) — Offline-Catch-up
 *     erfolgt beim nächsten Raum-Chat-Besuch via gossip-Digest.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MessageSquare, Send, ExternalLink, UsersRound } from "lucide-react";
import { loadHistory, saveHistory, type StoredMessage } from "@/app/lib/chats";
import {
  loadSpaceChatMessages,
  saveSpaceChatMessage,
  subscribeSpaceChatsChanged,
  type SpaceChatMessage,
} from "@/app/lib/space-chats";

const HISTORY_EVENT = "aregoland-chat-history-changed";

/** Wird gefeuert, wenn der Mini-Chat eine neue Nachricht in die History schreibt
 *  — damit andere Bubbles mit derselben roomId ihre Liste aktualisieren. */
function dispatchHistoryChanged(roomId: string) {
  window.dispatchEvent(
    new CustomEvent(HISTORY_EVENT, { detail: { roomId } }),
  );
}

/**
 * Normierte Darstellung einer Kommentar-Zeile — sowohl 1:1-StoredMessages als
 * auch Space-Chat-Nachrichten werden in dieses Format gegossen, damit das
 * Rendering einheitlich bleibt.
 */
interface MiniComment {
  id: string;
  text: string;
  isMe: boolean;
  authorName: string;
  /** Bereits formatierter Anzeige-Zeitstempel (HH:MM). */
  timeLabel: string;
}

interface SpaceRoute {
  spaceId: string;
  channelId: string;
}

interface MiniChatProps {
  /** Identifier des Containers (= TaskList.id bei Listen). */
  containerId: string;
  /** Anzeige-Name des Containers — wird in die Pille auf der Gegen-Seite gestempelt. */
  containerTitle: string;
  /** 1:1-Routing-Ziel (genau 1 anderes Mitglied). Null wenn nicht 1:1-Modus. */
  roomId: string | null;
  /** Die Aregoland-ID des einzigen anderen Mitglieds (1:1-Modus). */
  peerAregolandId: string | null;
  /** Anzeige des einzigen anderen Mitglieds (für Avatar-Initiale im 1:1-Modus). */
  peerName: string | null;
  /** Eigene Aregoland-ID + Anzeigename. */
  myAregolandId: string;
  myName: string;
  /**
   * 1160b: Multi-Member-Modus mit gefundenem Raum. Wenn gesetzt: lade Verlauf
   * aus dem Raum-Chat (channelId), Sende-Pfad geht über die WS-Mechanik des
   * Raum-Chats.
   */
  spaceRoute?: SpaceRoute | null;
  /**
   * 1160b: Empty-State-Modus für ≥ 2 Mitglieder ohne passenden Raum. Zeigt
   * Hinweis + „Gruppen-Chat anlegen"-Button (Klick → onCreateGroupChat).
   */
  noSpaceFound?: boolean;
  /** Empty-State-Action: legt impliziten Raum an (1160a). */
  onCreateGroupChat?: () => void;
  /**
   * Öffnet den vollen Chat (1:1 oder Raum-Chat). Im Space-Modus reicht der
   * Mini-Chat die ID des neuesten Container-Kommentars hoch (1165b), damit
   * App.tsx den `spaceDeepLink.focusMessageId` setzen und SpacesScreen direkt
   * auf die letzte Diskussion zu diesem Container scrollen kann.
   */
  onOpenChat?: (focusMessageId?: string) => void;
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
  peerName,
  myAregolandId,
  myName,
  spaceRoute = null,
  noSpaceFound = false,
  onCreateGroupChat,
  onOpenChat,
  highlightMessageId,
  onHighlightConsumed,
}: MiniChatProps) {
  const { t } = useTranslation();

  const channelId = spaceRoute?.channelId ?? null;
  const isSpaceMode = !!spaceRoute;
  const is1on1Mode = !!roomId && !!peerAregolandId && !isSpaceMode && !noSpaceFound;

  // ── Mode-spezifische History-Loader ────────────────────────────────────────

  const [oneOnOneMessages, setOneOnOneMessages] = useState<StoredMessage[]>(() =>
    roomId && is1on1Mode ? loadHistory(roomId) : [],
  );
  const [spaceMessages, setSpaceMessages] = useState<SpaceChatMessage[]>(() =>
    channelId ? loadSpaceChatMessages(channelId) : [],
  );
  const [input, setInput] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const [highlighted, setHighlighted] = useState<string | null>(null);

  // 1:1-Mode: lädt History neu, wenn sie sich von außen ändert.
  useEffect(() => {
    if (!is1on1Mode || !roomId) return;
    setOneOnOneMessages(loadHistory(roomId));
    const refresh = (e: Event) => {
      const detail = (e as CustomEvent<{ roomId?: string }>).detail;
      if (!detail?.roomId || detail.roomId === roomId) {
        setOneOnOneMessages(loadHistory(roomId));
      }
    };
    window.addEventListener(HISTORY_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(HISTORY_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [is1on1Mode, roomId]);

  // Space-Mode: lädt Verlauf neu, wenn `aregoland:space-chats-changed` für
  // den passenden Channel feuert (oder Cross-Tab via storage).
  useEffect(() => {
    if (!isSpaceMode || !channelId) return;
    setSpaceMessages(loadSpaceChatMessages(channelId));
    return subscribeSpaceChatsChanged((ch) => {
      if (ch && ch !== channelId) return;
      setSpaceMessages(loadSpaceChatMessages(channelId));
    });
  }, [isSpaceMode, channelId]);

  // ── Container-gefilterte Kommentare ────────────────────────────────────────

  const containerComments = useMemo<MiniComment[]>(() => {
    if (is1on1Mode) {
      return oneOnOneMessages
        .filter((m) => m.relatedTaskId === containerId)
        .map<MiniComment>((m) => ({
          id: m.id,
          text: m.text,
          isMe: m.sender === "me",
          authorName: m.sender === "me" ? myName || t("day.miniChatYou") : peerName ?? "",
          timeLabel: m.timestamp,
        }));
    }
    if (isSpaceMode) {
      return spaceMessages
        .filter((m) => m.relatedTaskId === containerId)
        .map<MiniComment>((m) => {
          const isMe = m.authorId === myAregolandId;
          return {
            id: m.id,
            text: m.text,
            isMe,
            authorName: isMe ? myName || t("day.miniChatYou") : m.authorName || "",
            timeLabel: new Date(m.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          };
        });
    }
    return [];
  }, [is1on1Mode, isSpaceMode, oneOnOneMessages, spaceMessages, containerId, myName, peerName, myAregolandId, t]);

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

  // ── Sende-Pfade ────────────────────────────────────────────────────────────

  const handleSend1on1 = (text: string) => {
    if (!roomId || !peerAregolandId) return;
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
    setOneOnOneMessages(next);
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
  };

  const handleSendSpace = (text: string) => {
    if (!spaceRoute) return;
    const msgId = `sptdm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const msg: SpaceChatMessage = {
      id: msgId,
      channelId: spaceRoute.channelId,
      authorId: myAregolandId,
      authorName: myName,
      text,
      timestamp: new Date().toISOString(),
      type: "text",
      relatedTaskId: containerId,
      relatedTaskTitle: containerTitle,
    };
    saveSpaceChatMessage(spaceRoute.channelId, msg);
    setSpaceMessages((prev) => [...prev, msg]);
    window.dispatchEvent(
      new CustomEvent("aregoland-send-space-task-discussion", {
        detail: {
          spaceId: spaceRoute.spaceId,
          channelId: spaceRoute.channelId,
          msg,
        },
      }),
    );
  };

  const handleSend = () => {
    const text = input.trim();
    if (!text) return;
    if (is1on1Mode) handleSend1on1(text);
    else if (isSpaceMode) handleSendSpace(text);
    else return;
    setInput("");
    requestAnimationFrame(() => {
      listEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    });
  };

  // ── Render ─────────────────────────────────────────────────────────────────

  // Empty-State: ≥ 2 Mitglieder, kein passender Raum.
  if (noSpaceFound) {
    return (
      <div className="border-t border-gray-700/60 bg-gray-900/40 px-4 py-3 space-y-2">
        <div className="flex items-start gap-2 text-xs text-gray-400">
          <UsersRound size={14} className="text-gray-500 shrink-0 mt-0.5" />
          <span className="flex-1">{t("day.miniChatNoGroupChat")}</span>
        </div>
        {onCreateGroupChat && (
          <button
            type="button"
            onClick={onCreateGroupChat}
            className="w-full text-[12px] font-semibold px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white transition-colors"
          >
            {t("day.miniChatCreateGroupChat")}
          </button>
        )}
      </div>
    );
  }

  // Keine sinnvolle Quelle (weder 1:1 noch Space) → nichts rendern.
  if (!is1on1Mode && !isSpaceMode) return null;

  const count = containerComments.length;
  const recent = containerComments.slice(-3);
  const headerLabel = t("day.miniChatHeader", { count });
  const placeholderKey = isSpaceMode ? "day.miniChatPlaceholderSpace" : "day.miniChatPlaceholder";
  // 1165b: ID des neuesten Container-Kommentars an `onOpenChat` mitgeben,
  // damit der Sprung in den vollen Chat auf die letzte Diskussion scrollen
  // kann (Space-Modus: SpacesScreen-Highlight, 1:1: noch nicht verkabelt).
  const lastCommentId = count > 0 ? containerComments[count - 1].id : undefined;

  return (
    <div className="border-t border-gray-700/60 bg-gray-900/30 px-3 py-2 space-y-1">
      <div className="flex items-center gap-2 px-1">
        <MessageSquare size={13} className="text-gray-400 shrink-0" />
        <span className="text-xs text-gray-400 flex-1">{headerLabel}</span>
        {count > 0 && onOpenChat && (
          <button
            type="button"
            onClick={() => onOpenChat(lastCommentId)}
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
            const initial = (m.authorName || "?").slice(0, 1).toUpperCase();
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
                    m.isMe
                      ? "bg-blue-700 text-white"
                      : "bg-gray-700 text-gray-200"
                  }`}
                  title={m.authorName}
                >
                  {initial}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[12px] text-gray-200 truncate">{m.text}</p>
                </div>
                <span className="text-[10px] text-gray-500 shrink-0">{m.timeLabel}</span>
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
          placeholder={t(placeholderKey)}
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

export { dispatchHistoryChanged };
