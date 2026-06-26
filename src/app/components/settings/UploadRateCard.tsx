/**
 * UploadRateCard — „Upload-Tempo" (524z Baustein 2, 578: in die Nest-Einstellung
 * verschoben).
 *
 * Drossel für den Sendepfad der Direkt-Übertragung: begrenzt, wie schnell Dateien
 * hochgeladen werden, damit die Wolke nicht die ganze Leitung belegt. Auswahl als
 * `ChoicePills` ('0' = unbegrenzt, sonst MB/s). Gespeichert wird Bytes/Sekunde auf
 * MiB-Basis (1 MB/s = 1024·1024 B/s), konsistent zur 1024er-Größenanzeige der App.
 */

import { useState, useEffect, useCallback } from "react";
import { Gauge, Check } from "lucide-react";
import { getCloudSettings, setCloudUploadRateLimit } from "@/app/lib/cloud-api";
import { loadIdentity, getSigningKey } from "@/app/auth/identity";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import ChoicePills from "../ChoicePills";
import NoticeBox from "../NoticeBox";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

type UploadRateChoice = '0' | '1' | '5' | '10';
const MIB = 1024 * 1024;

function choiceToBps(choice: UploadRateChoice): number | null {
  const mib = Number.parseInt(choice, 10);
  return mib > 0 ? mib * MIB : null;
}

function bpsToChoice(bps: number | null): UploadRateChoice {
  if (!bps || bps <= 0) return '0';
  const mib = Math.round(bps / MIB);
  if (mib <= 1) return '1';
  if (mib <= 5) return '5';
  return '10';
}

interface Props {
  t: TFn;
  isOpen: boolean;
  onToggle: () => void;
}

export default function UploadRateCard({ t, isOpen, onToggle }: Props) {
  const [uploadRate, setUploadRate] = useState<UploadRateChoice>('0');
  const [uploadRateSaved, setUploadRateSaved] = useState(false);

  useEffect(() => {
    const id = loadIdentity();
    if (!id) return;
    let cancelled = false;
    (async () => {
      try {
        const s = await getCloudSettings(id.deviceId);
        if (cancelled) return;
        setUploadRate(bpsToChoice(s.upload_rate_limit_bps));
      } catch {
        // Lokaler Index-Lesevorgang — Fehler hier nur still; UI bleibt auf Default.
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const handleChangeUploadRate = useCallback(async (next: UploadRateChoice) => {
    setUploadRate(next);
    setUploadRateSaved(false);
    const id = loadIdentity();
    if (!id) return;
    const signingKey = getSigningKey(id);
    if (!signingKey) return;
    try {
      await setCloudUploadRateLimit(signingKey, id.deviceId, choiceToBps(next));
      setUploadRateSaved(true);
    } catch {
      // Lokaler Index-Schreibvorgang — Fehler hier nur still; UI bleibt auf der Wahl.
    }
  }, []);

  return (
    <CollapsibleSection
      variant="card"
      title={t("cloud.transfer.cardTitle")}
      leading={<SectionTile icon={Gauge} tone="cyan" />}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="p-3 space-y-3">
        <p className="text-xs text-fg-muted">{t("cloud.transfer.description")}</p>

        <ChoicePills<UploadRateChoice>
          ariaLabel={t("cloud.transfer.rateLabel")}
          value={uploadRate}
          onChange={(v) => void handleChangeUploadRate(v)}
          options={[
            { value: "0", label: t("cloud.transfer.unlimited") },
            { value: "1", label: t("cloud.transfer.rate1") },
            { value: "5", label: t("cloud.transfer.rate5") },
            { value: "10", label: t("cloud.transfer.rate10") },
          ]}
        />

        {uploadRateSaved && (
          <span className="text-xs text-accent flex items-center gap-1">
            <Check size={14} aria-hidden="true" />
            {t("cloud.transfer.saved")}
          </span>
        )}

        <NoticeBox tone="info" icon={<Gauge size={14} aria-hidden="true" />}>
          {t("cloud.transfer.hint")}
        </NoticeBox>
      </div>
    </CollapsibleSection>
  );
}
