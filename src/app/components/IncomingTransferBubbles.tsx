import { useEffect, useRef, useState } from "react";
import { FileText, Image as ImageIcon } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import ProgressBar from "./ProgressBar";
import {
  subscribeTransfers, transferLabel, transferPercent, transfersFor,
  transferNumbers, type IncomingTransfer,
} from "@/app/lib/incoming-transfers";

// 3522 (`0 App Module.md` 0.1.111): a file on its way into this chat — from its
// head until the finished message stands here. One received bubble per file,
// in the order the heads came, at the chat's end; no time, no menu, no cancel.
// The finished message takes the same place (it is appended where these stand).

export default function IncomingTransferBubbles({
  roomId, isGroup, shownIds, onAppear,
}: {
  roomId: string;
  isGroup: boolean;
  /** Ids already in the chat — a finished file is shown as itself, never twice. */
  shownIds: ReadonlySet<string>;
  /** A new file started arriving — the chat scrolls to its end. */
  onAppear: () => void;
}) {
  const { t } = useTranslation();
  const [list, setList] = useState<IncomingTransfer[]>(() => transfersFor(roomId));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setList(transfersFor(roomId));
    return subscribeTransfers(() => { setList(transfersFor(roomId)); setNow(Date.now()); });
  }, [roomId]);
  const visible = list.filter((tr) => !shownIds.has(tr.msgId));
  // „Angehalten" without a new piece: the clock has to move on its own.
  const any = visible.length > 0;
  useEffect(() => {
    if (!any) return;
    const timer = setInterval(() => setNow(Date.now()), Math.min(5_000, transferNumbers().stallMs / 4));
    return () => clearInterval(timer);
  }, [any]);
  const countRef = useRef(0);
  useEffect(() => {
    if (visible.length > countRef.current) onAppear();
    countRef.current = visible.length;
  });
  if (!any) return null;
  return (
    <>
      {visible.map((tr) => {
        const what = tr.kind === "file"
          ? (tr.fileName || t("chat.file.fallbackName"))
          : t(`chat.transit.${tr.kind}`);
        const label = transferLabel(t, tr, now);
        return (
          <div key={tr.lineKey} className={`flex justify-start ${isGroup ? "ps-10" : ""}`} data-transit-id={tr.msgId}>
            <div className="max-w-[75%] min-w-0 rounded-2xl px-4 py-2 shadow-sm overflow-hidden bg-surface text-fg rounded-ss-none border border-line">
              {isGroup && tr.senderName && (
                <p className="text-[11px] font-semibold text-accent mb-1 truncate">{tr.senderName}</p>
              )}
              <div className="w-screen max-w-full">
                <div className="flex items-center gap-2 p-2 rounded-lg mb-2 bg-current/15">
                  {tr.kind === "image"
                    ? <ImageIcon size={18} className="shrink-0" aria-hidden="true" />
                    : <FileText size={18} className="shrink-0" aria-hidden="true" />}
                  <span className="text-sm truncate">{what}</span>
                </div>
                <ProgressBar
                  value={transferPercent(tr)}
                  label={label}
                  ariaLabel={t("chat.transit.aria", { what, name: tr.senderName })}
                />
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
}
