/**
 * NestMaintenanceCard — „Wartung" on the Nest page (6116br, designer build
 * order 6116t, sheet Designer/In-Bau/Nest-Wartung-Fassung2-6116.html; card 10
 * 10.94).
 *
 * Collapsed card at the very bottom of the owner's own Nest page, after
 * „Diagnose": „Neu starten" and „Ausschalten", each behind a confirm dialog
 * (restart default, shutdown destructive). The Nest's console is shut
 * (6116g); this is the way to restart or shut it down. The Nest only lays the
 * request (`POST /nest/power/restart|shutdown`, Nest 1.83); its root updater
 * carries it out a few seconds later.
 *
 * 6116i (10.95): below, „Notfall-Zugang" — one tap (no dialog, Aras Q1478)
 * makes a one-time code here and shows it (CodeReadout, two groups of four,
 * no copy) with its end; the Nest's console takes it once within the hour.
 * Only a device confirmed by EUDI may make one: on another the button stays
 * visible, locked, with the sentence why (0 App Module „Locked and visible").
 *
 * WHAT LEAVES THE DEVICE: on a confirmed tap, the one request to the own Nest
 * (sealed like every Nest call, `nestFetch`). For the emergency code only its
 * salted hash goes to the own Nest, never the code. Nothing is stored here —
 * the code stands on screen until the page is left.
 */
import { useState } from "react";
import { KeyRound, Loader2, Lock, Power, RotateCw, Wrench } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { getNestByteTransport } from "@/app/lib/nest/nest-byte-transport";
import { emergencyCodeGroups, emergencyHashBody, newEmergencyCode } from "@/app/lib/nest/nest-emergency-code";
import { useDeviceTrust } from "@/app/auth/device-trust";
import { formatClock } from "@/app/lib/clock-format";
import CodeReadout from "../CodeReadout";
import Button from "../Button";
import CollapsibleSection from "../CollapsibleSection";
import InlineError from "../InlineError";
import SectionTile from "../SectionTile";
import { ConfirmDialog } from "../ui/AppDialog";

type PowerAction = "restart" | "shutdown";

export default function NestMaintenanceCard({ nestUrl, onPower }: {
  nestUrl: string;
  /** A confirmed request the Nest took — the page shows „Startet neu …" (restart) or waits for the Nest to go. */
  onPower: (action: PowerAction) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState<PowerAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmed = useDeviceTrust();
  const [code, setCode] = useState<{ code: string; until: string } | null>(null);
  const [making, setMaking] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);

  const makeCode = async () => {
    setMaking(true);
    setCodeError(null);
    setCode(null);
    const fresh = newEmergencyCode();
    const r = await getNestByteTransport().requestNestEmergencyCode(nestUrl, await emergencyHashBody(fresh));
    setMaking(false);
    if (typeof r === "object") { setCode({ code: fresh, until: r.until }); return; }
    setCodeError(r === "no_updater" ? t("cloud.nestPage.noUpdater")
      : r === "old" ? t("cloud.nestPage.maintTooOld")
        : t("cloud.nestPage.maintFailed"));
  };

  const send = async (action: PowerAction) => {
    setBusy(true);
    setError(null);
    const r = await getNestByteTransport().requestNestPower(nestUrl, action);
    setBusy(false);
    setAsk(null);
    if (r === "ok") { onPower(action); return; }
    setError(r === "no_updater" ? t("cloud.nestPage.noUpdater")
      : r === "old" ? t("cloud.nestPage.maintTooOld")
        : t("cloud.nestPage.maintFailed"));
  };

  return (
    <CollapsibleSection
      variant="card"
      title={t("cloud.nestPage.maintTitle")}
      subtitle={t("cloud.nestPage.maintSubtitle")}
      leading={<SectionTile icon={Wrench} tone="blue" />}
      isOpen={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <div className="p-3 space-y-3" data-testid="nest-maintenance-card">
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => { setError(null); setAsk("restart"); }} disabled={busy}>
            {busy && ask === "restart" ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <RotateCw size={16} aria-hidden="true" />}
            {t("cloud.nestPage.maintRestart")}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => { setError(null); setAsk("shutdown"); }} disabled={busy}>
            {busy && ask === "shutdown" ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Power size={16} aria-hidden="true" />}
            {t("cloud.nestPage.maintShutdown")}
          </Button>
        </div>
        <InlineError>{error}</InlineError>
        <div className="border-t border-line pt-3 space-y-2" data-testid="nest-emergency">
          <div className="flex items-center gap-2">
            <KeyRound size={16} className="text-fg-muted shrink-0" aria-hidden="true" />
            <span className="text-sm font-medium text-fg">{t("cloud.nestPage.emergencyTitle")}</span>
          </div>
          <p className="text-xs text-fg-muted">{t("cloud.nestPage.emergencyIntro")}</p>
          <Button variant="secondary" size="sm" onClick={() => { void makeCode(); }} disabled={!confirmed || making}>
            {making ? <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              : !confirmed ? <Lock size={16} aria-hidden="true" /> : null}
            {t("cloud.nestPage.emergencyMake")}
          </Button>
          {!confirmed && <p className="text-xs text-fg-muted">{t("cloud.nestPage.emergencyLocked")}</p>}
          <InlineError>{codeError}</InlineError>
          {code && (
            <div className="space-y-2">
              <CodeReadout
                label={t("cloud.nestPage.emergencyCodeLabel")}
                value={emergencyCodeGroups(code.code)}
                hint={t("cloud.nestPage.emergencyCodeHint", { time: formatClock(Date.parse(code.until)) })}
              />
              <p className="text-xs text-fg-muted">{t("cloud.nestPage.emergencyElse")}</p>
            </div>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={ask !== null}
        onOpenChange={(o) => { if (!o && !busy) setAsk(null); }}
        title={ask === "shutdown" ? t("cloud.nestPage.maintShutdownAskTitle") : t("cloud.nestPage.maintRestartAskTitle")}
        description={ask === "shutdown" ? t("cloud.nestPage.maintShutdownAskBody") : t("cloud.nestPage.maintRestartAskBody")}
        confirmLabel={ask === "shutdown" ? t("cloud.nestPage.maintShutdown") : t("cloud.nestPage.maintRestart")}
        cancelLabel={t("common.cancel")}
        variant={ask === "shutdown" ? "destructive" : "default"}
        busy={busy}
        closeOnConfirm={false}
        onConfirm={() => { if (ask) void send(ask); }}
      />
    </CollapsibleSection>
  );
}
