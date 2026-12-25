/**
 * MiniChat — kompakter Diskussions-Streifen am Fuß einer Container-Bubble (1155d).
 *
 * Routing-Modi:
 *   - Genau 1 anderes Mitglied → 1:1-Modus. Kommentare wandern als normale
 *     Text-Nachrichten in den Verlauf des 1:1-Chats mit dem einzigen weiteren
 *     Mitglied, getaggt via `relatedTaskId` + `relatedTaskTitle`.
 *   - ≥ 2 andere Mitglieder → Read-Only-Hinweis (1167b). Eine echte Group-
 *     Chat-Send-Infrastruktur existiert im aktuellen Code-Stand nicht — die
 *     1160er-Räume-Konsolidierung wurde zurückgerollt, ein echter Group-Chat-
 *     Bau-Cluster ist separat geplant. Bis dahin: kein Send-Pfad, nur Hinweis.
 *   - 0 andere Mitglieder → MiniChat wird nicht gerendert (Self-Talk).
 *
 * Re-Use der bestehenden Infrastruktur:
 *   - 1:1 → loadHistory(roomId) aus `chats.ts`, P2P-Sendung über
 *     `use-calendar-sync-outbox.ts` (`aregoland-send-task-discussion`).
 *
 * Negativ-Liste:
 *   - Keine eigene Persistenz; lebt rein in der jeweiligen Chat-History.
 *   - Keine Lese-Markierung pro Container.
 *   - Keine EIGENE Warteschlange: der Kommentar liegt in der normalen
 *     Text-Warteschlange des 1:1-Chats (`savePendingMessage`, 886b) und in der
 *     Sende-Historie (Delta-Nachlieferung, 802). Er steht als `pending` im
 *     Verlauf, bis ein Versand gelingt (2944 e20) — vorher hieß er sofort
 *     „gesendet", auch wenn er nirgends lag.
 */

import { clockStamp, formatClockStamp } from "@/app/lib/clock-format";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { MessageSquare, Send, ExternalLink, UsersRound } from "lucide-react";
import Button from "./Button";
import TextField from "./TextField";
import { loadHistory, saveHistory, type StoredMessage } from "@/app/lib/chats";

const HISTORY_EVENT = "aregoland-chat-history-changed";

/** Wird gefeuert, wenn der Mini-Chat eine neue Nachricht in die History schreibt
 *  — damit andere Bubbles mit derselben roomId ihre Liste aktualisieren. */
function dispatchHistoryChanged(roomId: string) {
  window.dispatchEvent(
    new CustomEvent(HISTORY_EVENT, { detail: { roomId } }),
  );
}

/**
 * Normierte Darstellung einer Kommentar-Zeile — 1:1-StoredMessages werden in
 * dieses Format gegossen, damit das Rendering einheitlich bleibt.
 */
interface MiniComment {
  id: string;
  text: string;
  isMe: boolean;
  authorName: string;
  /** Bereits formatierter Anzeige-Zeitstempel (HH:MM). */
  timeLabel: string;
}

interface MiniChatProps {
  /** Identifier des Containers (= TaskList.id bei Listen). */
  containerId: string;
  /** Anzeige-Name des Containers — wird in die Pille auf der Gegen-Seite gestempelt. */
  containerTitle: string;
  /** 1:1-Routing-Ziel (genau 1 anderes Mitglied). Null wenn nicht 1:1-Modus. */
  roomId: string | null;
  /** Die Aregoland-ID des einzigen anderen Mitglieds (1:1-Modus). */
  peerDeviceId: string | null;
  /** Anzeige des einzigen anderen Mitglieds (für Avatar-Initiale im 1:1-Modus). */
  peerName: string | null;
  /** Eigene Aregoland-ID + Anzeigename. */
  myDeviceId: string;
  myName: string;
  /**
   * 1167b: ≥ 2 weitere Mitglieder — Read-Only-Hinweis statt Eingabe-Feld.
   * Sender-Pfad existiert nicht (kein echter Group-Chat-Mechanismus).
   */
  multiMemberReadOnly?: boolean;
  /** Öffnet den vollen 1:1-Chat. */
  onOpenChat?: () => void;
  /** Wenn gesetzt, scrollt der Mini-Chat auf den passenden Kommentar und
   *  hebt ihn kurz hervor (Deep-Link aus der Hauptchat-Pille). */
  highlightMessageId?: string | null;
  onHighlightConsumed?: () => void;
  /** 4477zb: the comment a pill led to on this visit of the page. It and
   *  everything after it stay shown when its tint is over. */
  showFrom?: string | null;
}

export default function MiniChat({
  containerId,
  containerTitle,
  roomId,
  peerDeviceId,
  peerName,
  myDeviceId,
  myName,
  multiMemberReadOnly = false,
  onOpenChat,
  highlightMessageId,
  onHighlightConsumed,
  showFrom = null,
}: MiniChatProps) {
  const { t } = useTranslation();

  const is1on1Mode = !!roomId && !!peerDeviceId && !multiMemberReadOnly;

  // ── 1:1-History-Loader ─────────────────────────────────────────────────────

  const [oneOnOneMessages, setOneOnOneMessages] = useState<StoredMessage[]>(() =>
    roomId && is1on1Mode ? loadHistory(roomId) : [],
  );
  const [input, setInput] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const [highlighted, setHighlighted] = useState<string | null>(null);

  // Lädt History neu, wenn sie sich von außen ändert.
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

  // ── Container-gefilterte Kommentare ────────────────────────────────────────

  const containerComments = useMemo<MiniComment[]>(() => {
    if (!is1on1Mode) return [];
    return oneOnOneMessages
      .filter((m) => m.relatedTaskId === containerId)
      .map<MiniComment>((m) => ({
        id: m.id,
        text: m.text,
        isMe: m.sender === "me",
        authorName: m.sender === "me" ? myName || t("day.miniChatYou") : peerName ?? "",
        timeLabel: formatClockStamp(m.timestamp),
      }));
  }, [is1on1Mode, oneOnOneMessages, containerId, myName, peerName, t]);

  // Deep-Link: passenden Kommentar hervorheben + scrollen.
  // 4477zb: once per jump. A comment that arrives meanwhile neither scrolls again
  // nor starts the tint anew, so the effect hangs on „it is there", not on the list.
  const highlightThere = !!highlightMessageId && containerComments.some((m) => m.id === highlightMessageId);
  const consumedRef = useRef(onHighlightConsumed);
  consumedRef.current = onHighlightConsumed;
  useEffect(() => {
    if (!highlightMessageId || !highlightThere) return;
    setHighlighted(highlightMessageId);
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(
        `[data-mini-chat-msg="${CSS.escape(highlightMessageId)}"]`,
      );
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    const timeout = setTimeout(() => {
      setHighlighted(null);
      consumedRef.current?.();
    }, 1800);
    return () => {
      clearTimeout(timeout);
      setHighlighted(null);
    };
  }, [highlightMessageId, highlightThere]);

  // ── Sende-Pfad (nur 1:1) ───────────────────────────────────────────────────

  const handleSend = () => {
    const text = input.trim();
    if (!text || !is1on1Mode || !roomId || !peerDeviceId) return;
    const msgId = `tdm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const stored: StoredMessage = {
      id: msgId,
      text,
      sender: "me",
      timestamp: clockStamp(),
      // „Wartet", bis der Versand gelingt — der Sende-Pfad stuft auf „gesendet"
      // hoch (2944 e20).
      status: "pending",
      type: "task_discussion_marker",
      relatedTaskId: containerId,
      relatedTaskTitle: containerTitle,
    };
    const next = [...loadHistory(roomId), stored];
    // Steht er nicht im Verlauf (Speicher voll), bleibt der Text im Feld — der
    // Chat-Speicher-Hinweis sagt warum; nichts geht als „gesendet" durch.
    if (!saveHistory(roomId, next).holds(msgId)) return;
    setOneOnOneMessages(next);
    dispatchHistoryChanged(roomId);
    window.dispatchEvent(
      new CustomEvent("aregoland-send-task-discussion", {
        detail: {
          peerDeviceId,
          msgId,
          text,
          relatedTaskId: containerId,
          relatedTaskTitle: containerTitle,
        },
      }),
    );
    setInput("");
    requestAnimationFrame(() => {
      listEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    });
  };

  // ── Render ─────────────────────────────────────────────────────────────────

  // 1167b: Read-Only-Hinweis bei ≥ 2 weiteren Mitgliedern.
  if (multiMemberReadOnly) {
    return (
      <div className="border-t border-line bg-background px-4 py-3">
        <div className="flex items-start gap-2 text-xs text-fg-muted">
          <UsersRound size={14} className="text-fg-muted shrink-0 mt-0.5" aria-hidden="true" />
          <span className="flex-1">{t("day.miniChatGroupPending")}</span>
        </div>
      </div>
    );
  }

  if (!is1on1Mode) return null;

  const count = containerComments.length;
  const recent = containerComments.slice(-3);
  const headerLabel = t("day.miniChatHeader", { count });

  // Deep-Link (175b): Zeigt der Hauptchat-Sprung auf einen älteren Kommentar,
  // der nicht unter den 3 neuesten liegt, muss er trotzdem gerendert werden —
  // sonst findet der Highlight-querySelector kein DOM-Element. In dem Fall ab
  // dem Ziel-Kommentar bis zum Ende anzeigen, sonst die 3 neuesten. 4477zb: that
  // holds for the whole visit of the page (`showFrom`), not only while it is tinted.
  const from = highlightMessageId ?? showFrom;
  const fromAt = from ? containerComments.findIndex((m) => m.id === from) : -1;
  const displayed = fromAt >= 0 && fromAt < count - recent.length ? containerComments.slice(fromAt) : recent;

  return (
    <div className="border-t border-line bg-background px-3 py-2 space-y-1">
      <div className="flex items-center gap-2 px-1">
        <MessageSquare size={13} className="text-fg-muted shrink-0" aria-hidden="true" />
        <span className="text-xs text-fg-muted flex-1">{headerLabel}</span>
        {count > 0 && onOpenChat && (
          /* Akzent-Schrift OHNE Unterstrich ist weder gültiger Knopf noch
             gültiger Link (0.1.7) — und das `hover:text-accent` setzte die
             Farbe auf sich selbst, gab also nirgends eine Rückmeldung. Hier
             wird es der Knopf: die Zeile ist eine Werkzeug-Leiste über dem
             Verlauf, kein Fließtext, in dem ein Link stünde. `ghost`, weil es
             die leichte Aktion neben dem Verlauf ist. */
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onOpenChat()}
            className="-my-1 px-2 text-[11px]"
          >
            <ExternalLink size={11} aria-hidden="true" />
            <span>{t("day.miniChatOpen")}</span>
          </Button>
        )}
      </div>

      {displayed.length === 0 ? (
        <div className="px-1 py-1 text-[11px] text-fg-muted italic">
          {t("day.miniChatEmpty")}
        </div>
      ) : (
        <div className="space-y-1">
          {displayed.map((m) => {
            const initial = (m.authorName || "?").slice(0, 1).toUpperCase();
            const isHighlighted = highlighted === m.id;
            return (
              <div
                key={m.id}
                data-mini-chat-msg={m.id}
                className={`flex items-start gap-2 px-1 py-1 rounded-md transition-colors ${
                  isHighlighted ? "bg-icon-cyan-soft" : ""
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full text-[9px] font-bold flex items-center justify-center shrink-0 ${
                    m.isMe
                      ? "bg-accent text-accent-fg"
                      : "bg-surface-2 text-fg-muted"
                  }`}
                  title={m.authorName}
                >
                  {initial}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[12px] text-fg-muted truncate">{m.text}</p>
                </div>
                <span className="text-[10px] text-fg-muted shrink-0">{m.timeLabel}</span>
              </div>
            );
          })}
          <div ref={listEndRef} />
        </div>
      )}

      <div className="flex items-center gap-2 px-1 pt-1">
        <TextField
          ref={inputRef}
          value={input}
          onChange={setInput}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
          placeholder={t("day.miniChatPlaceholder")}
          ariaLabel={t("day.miniChatPlaceholder")}
          size="sm"
          className="flex-1"
        />
        <Button
          size="icon"
          onClick={handleSend}
          disabled={!input.trim()}
          aria-label={t("day.miniChatSend")}
        >
          <Send size={13} aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

export { dispatchHistoryChanged };
