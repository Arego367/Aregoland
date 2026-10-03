import { useState } from "react";
import { useTranslation } from "@/i18n/react";
import { Trash2 } from "lucide-react";
import { CenteredAlertDialog, AlertDialogTitle } from "@/app/components/ui/AppDialog";
import Badge from "./Badge";
import Button from "./Button";
import GuardianBitteStateLine from "./GuardianBitteStateLine";
import LiveRegion from "./LiveRegion";
import { resolvePeerLabel, resolveContactAlId } from "@/app/lib/app-helpers";
import { withdrawGuardianBitteAt, type OpenGuardianBitte } from "@/app/lib/guardian-bitte-state";
import type { ContactBitte } from "@/app/lib/guardian-bitten";

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = (parts[0]?.[0] ?? "").toUpperCase();
  const second = (parts[1]?.[0] ?? parts[0]?.[1] ?? "").toUpperCase();
  return first + second;
}

/**
 * The sheet behind a child's contact-scan Bitte in Menschen (`0 App Module.md`
 * 0.1.74, the row and sheet of 0.1.73): circle, name out of the cascade, AL-ID
 * (else „AL-ID unbekannt", never the device id), the kind and the state line,
 * and the one way out — „Bitte zurückziehen" with its sentence, in the place
 * 0.1.73 gives „Eintrag entfernen". One control, no second confirmation:
 * opening the sheet is already the deliberate step.
 *
 * Nothing about the guardian stands here (**P9**): not which device, not how
 * many, not when.
 */
export default function GuardianBitteSheet({ open, onClose }: {
  open: OpenGuardianBitte<ContactBitte> | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  const close = () => { setFailed(false); onClose(); };
  return (
    <CenteredAlertDialog
      open={open !== null}
      onOpenChange={(o) => { if (!o) close(); }}
      size="sm"
      ariaLabel={t("spaces.joinWaitingGuardian")}
    >
      {open && (() => {
        const { bitte, sign } = open;
        const name = resolvePeerLabel(bitte.deviceId, bitte.displayName);
        const alId = resolveContactAlId(bitte.deviceId) ?? bitte.alId ?? null;
        return (
          <div className="space-y-5">
            <div className="flex flex-col items-center text-center space-y-3">
              <div className="w-20 h-20 rounded-full overflow-hidden bg-icon-blue-solid text-white flex items-center justify-center">
                <span className="text-2xl font-bold select-none" aria-hidden="true">{getInitials(name)}</span>
              </div>
              <div>
                <AlertDialogTitle className="text-xl font-bold text-fg">{name}</AlertDialogTitle>
                <p className={`text-sm text-fg-muted mt-1 break-all ${alId ? "font-mono" : ""}`}>{alId ?? t("profile.alIdUnknown")}</p>
              </div>
              <div className="flex flex-col items-center gap-1.5">
                <Badge tone="neutral">{t("spaces.joinWaitingGuardian")}</Badge>
                <GuardianBitteStateLine sign={sign} />
              </div>
            </div>
            <div className="space-y-2">
              <Button
                variant="secondary"
                block
                aria-label={t("childLock.bitteWithdrawAria", { name })}
                onClick={() => {
                  if (withdrawGuardianBitteAt(bitte)) close();
                  else setFailed(true);
                }}
              >
                <Trash2 size={18} aria-hidden="true" />
                {t("childLock.bitteWithdraw")}
              </Button>
              <p className="text-xs text-fg-muted leading-relaxed">{t("childLock.bitteWithdrawSentence")}</p>
              {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Absage beim Erscheinen stumm. */}
              <LiveRegion tone="assertive">
                {failed && <p className="text-xs text-danger">{t("childLock.bitteWithdrawFailed")}</p>}
              </LiveRegion>
              <Button variant="ghost" block onClick={close}>{t("common.close")}</Button>
            </div>
          </div>
        );
      })()}
    </CenteredAlertDialog>
  );
}
