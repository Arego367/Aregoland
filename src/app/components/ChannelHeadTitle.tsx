import { Hash, Lock, Unlock } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import HeaderTitle from "./HeaderTitle";

interface ChannelHeadTitleProps {
  name: string;
  /** Is the channel's encryption ready? `null`: nobody else is in the house, no lock. */
  encrypted: boolean | null;
  mls: boolean;
}

/**
 * The open channel in the house's header (cards 0.1.1 exception 4, 6.24): „#",
 * its name as the page's title, then lock and „MLS". The name gives way, the
 * badges never do; in a narrow header the gaps are 4 px (7189).
 */
export default function ChannelHeadTitle({ name, encrypted, mls }: ChannelHeadTitleProps) {
  const { t } = useTranslation();
  const lockLabel = encrypted ? t("spaces.channelEncrypted") : t("spaces.channelKeysPending");
  const mlsLabel = t("spaces.channelMls");
  return (
    <div className="flex items-center gap-2 min-w-0 flex-1 [@container(max-width:375px)]:gap-[4px]">
      <Hash size={18} className="text-fg-muted shrink-0" aria-hidden="true" />
      <HeaderTitle
        title={name}
        oneLine
        after={(encrypted !== null || mls) && (
          <>
            {encrypted !== null && (
              <span title={lockLabel} className="shrink-0">
                {encrypted
                  ? <Lock size={14} className="text-accent" aria-label={lockLabel} />
                  : <Unlock size={14} className="text-warning" aria-label={lockLabel} />}
              </span>
            )}
            {mls && (
              <span
                title={mlsLabel}
                aria-label={mlsLabel}
                className="shrink-0 px-1.5 py-0.5 rounded-md bg-icon-indigo-soft text-icon-indigo text-[9px] font-bold uppercase tracking-wider ring-1 ring-icon-indigo/50"
              >
                MLS
              </span>
            )}
          </>
        )}
      />
    </div>
  );
}
