import { useTranslation } from "@/i18n/react";
import { senderNamedRequest } from "@/app/lib/app-helpers";

/**
 * Under a stranger's AL-ID, before one accepts (card 4 4.28, 6958): name and
 * AL-ID are the sender's own word. Only the device id is checked against the
 * key (`isKeySelfCertifying`); of the AL-ID only the shape is
 * (`normalizeAlId`). The name is left out of the sentence when the shown one is
 * mine or known here already. Without an AL-ID there is no line.
 */
export default function UncheckedLine({ deviceId, displayName, alId }: { deviceId: string; displayName?: string; alId?: string | null }) {
  const { t } = useTranslation();
  if (!alId) return null;
  return (
    <div className="text-xs text-fg-muted" data-unchecked-line>
      {t(senderNamedRequest({ deviceId, displayName, alId }) ? "contactRequest.uncheckedNameAndId" : "contactRequest.uncheckedId")}
    </div>
  );
}
