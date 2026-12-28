import { useTranslation } from "@/i18n/react";
import UncheckedLine from "@/app/components/UncheckedLine";
import { resolveContactAlId, resolveKnownContactRequestName } from "@/app/lib/app-helpers";
import type { PendingChildRequest } from "@/app/lib/parent-inbox";

/**
 * Who asks for the child, on the guardian's card „Anfragen für deine Kinder"
 * (card 4 4.9): the name, the AL-ID unless it is the name already, and that
 * neither is checked (6958).
 *
 * A known contact shows the AL-ID stored with it. For a stranger the one the
 * request brought stands here; without either the line is left out — nothing
 * loads and „AL-ID unbekannt" gave the guardian nothing to act on (P16).
 */
export default function ChildRequestPerson({ req }: { req: Pick<PendingChildRequest, "fromDeviceId" | "fromDisplayName" | "fromAlId"> }) {
  const { t } = useTranslation();
  const asker = { deviceId: req.fromDeviceId, displayName: req.fromDisplayName, alId: req.fromAlId };
  const name = resolveKnownContactRequestName(asker) ?? t("menschen.unknownLabel");
  const held = resolveContactAlId(req.fromDeviceId);
  const alId = held ?? req.fromAlId;
  return (
    <>
      <div className="font-medium text-sm text-fg truncate">{name}</div>
      {alId && alId !== name && <div className="text-[11px] text-fg-muted truncate font-mono">{alId}</div>}
      {!held && <UncheckedLine {...asker} />}
    </>
  );
}
