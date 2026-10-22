import { useEffect, useRef, useState } from "react";
import { Wallet, ShieldCheck, Info } from "lucide-react";
import { loadIdentity } from "@/app/auth/identity";
import { loadProvenAge } from "@/app/auth/fsk";
import {
  eudiSandboxReady, startEudiSandbox, readEudiSandboxStatus, mirrorWalletProvenFsk,
} from "@/app/lib/eudi-sandbox";
import Button from "../Button";
import NoticeBox from "../NoticeBox";
import QrCodeTile from "../QrCodeTile";
import LiveRegion from "../LiveRegion";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";

interface EudiWalletCardProps {
  t: (key: string, opts?: Record<string, unknown>) => string;
  isOpen: boolean;
  onToggle: () => void;
}

type Phase =
  | { kind: "idle" }
  | { kind: "starting" }
  | { kind: "waiting"; transactionId: string; walletUrl: string; expiresAt: number }
  | { kind: "done"; level: number; age: number; raised: boolean }
  | { kind: "under12" }
  | { kind: "error"; key: string };

const POLL_MS = 2000;

/**
 * 3304 — „Alter mit EU-Wallet bestätigen", the round trip against the federal
 * EUDI sandbox. The card stands only where the server can run it (`ready`:
 * lever on AND access certificate in the code) — today the test instance
 * only. Arrangement of existing blocks: CollapsibleSection, NoticeBox, Button,
 * QrCodeTile (the wallet link is a foreign-standard code: no Aregoland stamp,
 * 0.1.19 rule 4), LiveRegion for the outcome.
 */
export default function EudiWalletCard({ t, isOpen, onToggle }: EudiWalletCardProps) {
  const [ready, setReady] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    void eudiSandboxReady().then((r) => { if (alive.current) setReady(r); });
    return () => { alive.current = false; };
  }, []);

  // Ask how it went until the wallet answered or the round trip ran out.
  useEffect(() => {
    if (phase.kind !== "waiting") return;
    let stop = false;
    let timer = 0;
    const tick = async () => {
      if (stop) return;
      if (Date.now() > phase.expiresAt + POLL_MS) { setPhase({ kind: "error", key: "settings.eudiWalletExpired" }); return; }
      const st = await readEudiSandboxStatus(phase.transactionId);
      if (stop || !alive.current) return;
      if (st.state === "done") {
        if (st.provenFsk === 0) { setPhase({ kind: "under12" }); return; }
        const identity = loadIdentity();
        const held = identity && st.raised ? await mirrorWalletProvenFsk(identity) : null;
        if (!alive.current) return;
        setPhase({ kind: "done", level: held ?? st.provenFsk, age: loadProvenAge() || st.provenAge, raised: st.raised });
        return;
      }
      if (st.state === "failed") {
        setPhase({ kind: "error", key: st.reason === "expired" ? "settings.eudiWalletExpired" : "settings.eudiWalletFailed" });
        return;
      }
      timer = window.setTimeout(tick, POLL_MS);
    };
    timer = window.setTimeout(tick, POLL_MS);
    return () => { stop = true; window.clearTimeout(timer); };
  }, [phase]);

  if (!ready) return null;

  const start = async () => {
    const identity = loadIdentity();
    if (!identity) { setPhase({ kind: "error", key: "settings.eudiWalletFailed" }); return; }
    setPhase({ kind: "starting" });
    const res = await startEudiSandbox(identity);
    if (!alive.current) return;
    if (!res.ok) {
      setPhase({
        kind: "error",
        key: res.errorCode === "timestamp_expired" ? "settings.fskChoiceErrClock" : "settings.eudiWalletFailed",
      });
      return;
    }
    setPhase({ kind: "waiting", transactionId: res.transactionId, walletUrl: res.walletUrl, expiresAt: res.expiresAt });
  };

  const startLabel = t("settings.eudiWalletStart");

  return (
    <CollapsibleSection
      variant="card"
      title={t("settings.eudiWalletTitle")}
      leading={<SectionTile icon={Wallet} tone="green" />}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="p-3 space-y-3">
        <NoticeBox tone="info" icon={<Info size={20} aria-hidden="true" />}>
          <p>{t("settings.eudiWalletSandboxNote")}</p>
        </NoticeBox>

        {phase.kind === "waiting" && (
          <div className="space-y-3">
            {/* 3304q: the wallet on THIS phone is the usual case — the button
                comes first; the code is for a wallet on another device. */}
            <Button
              block
              aria-label={t("settings.eudiWalletOpenHere")}
              onClick={() => { window.location.href = phase.walletUrl; }}
            >
              <Wallet size={18} aria-hidden="true" />
              {t("settings.eudiWalletOpenHere")}
            </Button>
            <p className="text-sm text-fg-muted text-center">{t("settings.eudiWalletScanHint")}</p>
            <QrCodeTile value={phase.walletUrl} ariaLabel={t("settings.eudiWalletQrLabel")} className="mx-auto" />
            <p className="text-xs text-fg-muted text-center">{t("settings.eudiWalletWaiting")}</p>
          </div>
        )}

        {/* The outcome lands in a region that stands there beforehand (0.1.64). */}
        <LiveRegion tone="polite">
          {phase.kind === "done" && (
            <NoticeBox tone="accent" icon={<ShieldCheck size={16} aria-hidden="true" />}>
              <p className="font-medium">
                {phase.raised
                  ? t("settings.eudiWalletDone", { level: phase.level, age: phase.age })
                  : t("settings.eudiWalletDoneNoRaise", { level: phase.level, age: phase.age })}
              </p>
            </NoticeBox>
          )}
          {phase.kind === "under12" && (
            <p className="text-sm text-fg-muted">{t("settings.eudiWalletUnder12")}</p>
          )}
          {phase.kind === "error" && (
            <p className="text-sm text-danger">{t(phase.key)}</p>
          )}
        </LiveRegion>

        {phase.kind !== "waiting" && phase.kind !== "done" && (
          <Button block disabled={phase.kind === "starting"} aria-label={startLabel} onClick={start}>
            <Wallet size={18} aria-hidden="true" />
            {phase.kind === "starting" ? t("common.loading") : startLabel}
          </Button>
        )}
      </div>
    </CollapsibleSection>
  );
}
