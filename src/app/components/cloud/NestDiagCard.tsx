/**
 * NestDiagCard — „Diagnose" on the Nest page (5355a, sheet
 * Designer/In-Bau/Nest-Umbau-Fassung3-5148.html, card „Was gebaut wird";
 * card 10 10.85).
 *
 * Collapsed card at the very bottom of the Nest page: what the Nest writes down
 * about itself (`GET /nest/diag`, daemon nest-diag.js — labels, counts, sizes
 * and times only, 5148p §E) in the groups Läuft, Verbindung, Post, Fundsachen
 * and Fehler, then „Diagnose jetzt senden". Fundsachen and Fehler stand only
 * when they hold something.
 *
 * WHAT LEAVES THE DEVICE: nothing, until the owner taps „Diagnose jetzt
 * senden". That tap sends the card's lines in English (`nestDiagText`) once,
 * through the app's own diagnostics send (`sendNestDiagnosticsNow`, POST
 * /support/diagnostics, kind manual). The Nest's lines are no recording: the
 * daily automatic send and the Diagnose page never carry them (5148t).
 *
 * Only the owner's door answers (a guest place gets 403); on a guest place, a
 * Nest from before 1.60 or one out of reach the card is not shown.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Ban, Clock, Inbox, Link2, MapPin, Package, Power, Send, Server, ShieldCheck, Stethoscope, TriangleAlert, type LucideIcon,
} from "lucide-react";
import { useTranslation } from "@/i18n/react";
import i18n from "@/i18n/i18n";
import { getNestByteTransport, type NestDiag } from "@/app/lib/nest/nest-byte-transport";
import { sendNestDiagnosticsNow, type SendNowOutcome } from "@/app/lib/diagnostics-auto-send";
import { formatClock, formatDate } from "@/app/lib/clock-format";
import { formatDeviceLastSeen } from "../settings/device-list-parts";
import Button from "../Button";
import CollapsibleSection from "../CollapsibleSection";
import InlineError from "../InlineError";
import SectionTile from "../SectionTile";
import { diagGroups, diagSubtitle, nestDiagText, type NestDiagRow } from "./nest-state";

const ROW_ICONS: Record<string, LucideIcon> = {
  up: Clock, restart: Power, server: ShieldCheck, aregoland: Link2, address: Server, reported: MapPin,
  inbox: Inbox, waiting: Send, refused: Ban, found: Package, error: TriangleAlert,
};

export default function NestDiagCard({ nestUrl, route, formatStorage }: {
  nestUrl: string;
  route: "address" | "line" | null;
  formatStorage: (bytes: number) => string;
}) {
  const { t } = useTranslation();
  const transport = useMemo(() => getNestByteTransport(), []);
  const [diag, setDiag] = useState<NestDiag | null>(null);
  const [open, setOpen] = useState(false);
  const [sendState, setSendState] = useState<"idle" | "sending" | SendNowOutcome>("idle");

  const read = useCallback(() => {
    void transport.fetchNestDiag(nestUrl).then((d) => { if (d) setDiag(d); });
  }, [transport, nestUrl]);
  useEffect(() => { read(); }, [read]);
  // Opened: read again, and every 30 s while it stays open.
  useEffect(() => {
    if (!open) return;
    read();
    const id = window.setInterval(read, 30_000);
    return () => window.clearInterval(id);
  }, [open, read]);

  const send = useCallback(() => {
    if (!diag) return;
    setSendState("sending");
    void sendNestDiagnosticsNow(nestDiagText(diag, route))
      .then((outcome) => setSendState(outcome))
      .catch(() => setSendState("failed"));
  }, [diag, route]);

  if (!diag) return null;

  const groups = diagGroups(diag, t, {
    size: formatStorage,
    day: (ms) => formatDate(ms, { day: "2-digit", month: "2-digit" }),
    time: (ms) => formatClock(ms),
    weekday: (ms) => formatDate(ms, { weekday: "short", day: "2-digit", month: "2-digit" }),
    ago: (ms) => formatDeviceLastSeen(new Date(ms).toISOString(), t, i18n.language),
  }, route);
  const sendError = sendState === "no-session" ? t("settings.diagnostics.sendNow.noSession")
    : sendState === "too-often" ? t("settings.diagnostics.sendNow.tooOften")
      : sendState === "failed" || sendState === "nothing" ? t("settings.diagnostics.sendNow.failed")
        : null;

  return (
    <CollapsibleSection
      variant="card"
      title={t("cloud.nestPage.diagTitle")}
      subtitle={diagSubtitle(diag, t)}
      leading={<SectionTile icon={Stethoscope} tone="cyan" />}
      isOpen={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <div className="p-3" data-testid="nest-diag-card">
        <div className="space-y-4">
          <p className="text-xs text-fg-muted px-1">{t("cloud.nestPage.diagIntro")}</p>
          <DiagGroup title={t("cloud.nestPage.diagGroupRun")} rows={groups.run} />
          <DiagGroup title={t("cloud.nestPage.diagGroupLine")} rows={groups.line} />
          <DiagGroup title={t("cloud.nestPage.diagGroupMail")} rows={groups.mail} />
          <DiagGroup title={t("cloud.nestPage.diagGroupFound")} rows={groups.found} intro={t("cloud.nestPage.diagFoundIntro")} />
          <DiagGroup title={t("cloud.nestPage.diagGroupErrors")} rows={groups.errors} />
          <div className="space-y-1">
            <Button
              variant="secondary"
              size="sm"
              block
              onClick={send}
              disabled={sendState === "sending"}
              aria-describedby={sendError ? "nest-diag-send-error" : undefined}
            >
              <Send size={16} aria-hidden="true" />
              {sendState === "sending" ? t("settings.diagnostics.sendNow.sending") : t("settings.diagnostics.sendNow.button")}
            </Button>
            <p role="status" className="text-xs text-fg-muted px-1">
              {sendState === "sent" ? t("settings.diagnostics.sendNow.sent") : null}
            </p>
            <InlineError id="nest-diag-send-error">{sendError}</InlineError>
          </div>
        </div>
      </div>
    </CollapsibleSection>
  );
}

/** One group: its small heading, an optional sentence, its rows; nothing when it has no rows. */
function DiagGroup({ title, rows, intro }: { title: string; rows: NestDiagRow[]; intro?: string }) {
  if (rows.length === 0) return null;
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-fg-muted px-1 uppercase tracking-wide">{title}</p>
      <div className="space-y-3">
        {intro && <p className="text-xs text-fg-muted px-1">{intro}</p>}
        {rows.map((r, i) => {
          const Icon = ROW_ICONS[r.key] ?? Clock;
          const warnIcon = r.key === "error";
          return (
            <div key={`${r.key}-${i}`} className="flex items-center gap-2">
              <Icon size={16} className={`${warnIcon ? "text-warning" : "text-fg-muted"} shrink-0`} aria-hidden="true" />
              <span className="text-sm text-fg">{r.label}</span>
              <span className={`ms-auto text-xs text-end ${r.warn ? "text-warning" : "text-fg-muted"}`}>{r.value}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
