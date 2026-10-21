/**
 * „Weitere aus dem ganzen Chat wählen" (3384, card 0.1.104): the chat in a
 * selection state. No limit — every message of the chat, older or newer than
 * the reported one, years back. Header: X (back without change), „<n>
 * ausgewählt", „Fertig"; under it the pills „Letzte 5" (the reported one and
 * the 5 before), „Markierte (n)" (adds every marked one) and „Keine"; a round
 * check left of every bubble, the whole row taps. It opens at the reported
 * message. No composer — nothing is written here.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import { cn } from "./ui/utils";
import type { StoredMessage } from "@/app/lib/chats";
import { messageDay, messageWhen } from "@/app/lib/message-when";

/** How many before the reported message „Letzte 5" takes. */
const LAST = 5;

export default function ReportMessagePicker({ messages, reportedId, chosen, marked, who, line, onCancel, onDone }: {
  /** The chat's messages, oldest first (no call rows). */
  messages: ReadonlyArray<StoredMessage>;
  /** The reported message — always along, its check cannot be taken off. */
  reportedId: string | null;
  chosen: ReadonlySet<string>;
  /** The chat's marked messages (message-marks.ts). */
  marked: ReadonlySet<string>;
  who: (m: StoredMessage) => string;
  line: (m: StoredMessage) => string;
  onCancel: () => void;
  onDone: (chosen: Set<string>) => void;
}) {
  const { t } = useTranslation();
  const [sel, setSel] = useState<Set<string>>(() => new Set(chosen));
  const listRef = useRef<HTMLDivElement>(null);
  const markedHere = useMemo(() => messages.filter((m) => marked.has(m.id)).map((m) => m.id), [messages, marked]);
  const count = sel.size + (reportedId ? 1 : 0);

  // Opens at the reported message — or at the newest when there is none.
  useEffect(() => {
    const el = reportedId ? listRef.current?.querySelector<HTMLElement>(`[data-pick-id="${CSS.escape(reportedId)}"]`) : null;
    if (el) el.scrollIntoView({ block: "center" });
    else listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [reportedId]);

  const lastFive = () => {
    const i = reportedId ? messages.findIndex((m) => m.id === reportedId) : messages.length;
    setSel(new Set(messages.slice(Math.max(0, i - LAST), i < 0 ? messages.length : i).map((m) => m.id)));
  };
  const toggle = (id: string) => setSel((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  let lastDay = "";
  return (
    <div className="fixed inset-0 z-50 bg-background text-fg flex flex-col" role="dialog" aria-modal="true" aria-label={t("chat.report.pickMore")}>
      <header className="shrink-0 px-3 pt-[calc(0.75rem_+_env(safe-area-inset-top))] pb-2 border-b border-line flex items-center gap-2">
        <Button data-device-back variant="ghost" size="icon" onClick={onCancel} className="text-fg-muted" aria-label={t("common.cancel")}>
          <X size={20} aria-hidden="true" />
        </Button>
        <p className="flex-1 text-base font-bold" aria-live="polite">{t("chat.report.pickCount", { count })}</p>
        <Button size="sm" onClick={() => onDone(sel)}>{t("chat.report.done")}</Button>
      </header>
      <div className="shrink-0 px-3 py-2 flex gap-2 border-b border-line overflow-x-auto">
        {[
          { id: "last", label: t("chat.report.pickLast5"), run: lastFive },
          { id: "marked", label: t("chat.report.pickMarked", { count: markedHere.length }), run: () => setSel((s) => new Set([...s, ...markedHere.filter((x) => x !== reportedId)])), disabled: markedHere.length === 0 },
          { id: "none", label: t("chat.report.pickNone"), run: () => setSel(new Set()) },
        ].map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={p.run}
            disabled={p.disabled}
            className="shrink-0 min-h-[36px] px-3 rounded-full border border-line bg-surface text-sm text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
          >
            {p.label}
          </button>
        ))}
      </div>
      <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto px-3 py-3 flex flex-col gap-2">
        {messages.map((m) => {
          const day = messageDay(m);
          const sep = day && day !== lastDay ? day : null;
          if (day) lastDay = day;
          const isReported = m.id === reportedId;
          const on = isReported || sel.has(m.id);
          const mine = m.sender === "me";
          return (
            <div key={m.id} className="flex flex-col gap-2">
              {sep && (
                <div className="flex justify-center">
                  <span className="bg-surface border border-line text-fg-muted text-xs px-3 py-1 rounded-full shadow-sm">{sep}</span>
                </div>
              )}
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                aria-disabled={isReported}
                data-pick-id={m.id}
                onClick={() => { if (!isReported) toggle(m.id); }}
                className="w-full flex items-center gap-3 text-start rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span
                  aria-hidden="true"
                  className={cn("shrink-0 w-6 h-6 rounded-full border-2 flex items-center justify-center", on ? "bg-accent border-accent text-accent-fg" : "border-line-strong")}
                >
                  {on && <Check size={14} />}
                </span>
                <span className={cn("flex-1 min-w-0 flex", mine ? "justify-end" : "justify-start")}>
                  <span
                    className={cn(
                      "max-w-[80%] min-w-0 rounded-2xl px-4 py-2 shadow-sm",
                      mine ? "bg-accent text-accent-fg rounded-se-none" : "bg-surface text-fg rounded-ss-none border border-line",
                      on && "ring-2 ring-accent",
                    )}
                  >
                    {!mine && <span className="block text-[11px] font-semibold opacity-80">{who(m)}</span>}
                    <span className="block text-[15px] leading-relaxed whitespace-pre-wrap break-words" style={{ overflowWrap: "anywhere" }}>{line(m)}</span>
                    <span className="block text-[10px] text-end opacity-80 mt-1">{messageWhen(m)}</span>
                  </span>
                </span>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
