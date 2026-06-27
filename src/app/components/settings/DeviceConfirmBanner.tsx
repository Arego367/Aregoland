/**
 * DeviceConfirmBanner — Aufgabe 593a (Geräte-Vertrauensmodell).
 *
 * Zeigt nur auf einem NOCH NICHT EUDI-bestätigten Gerät einen Hinweis, dass
 * kritische Aktionen gesperrt sind, plus den Weg, das Gerät zu bestätigen
 * (eigenen EUDI-Hash einkoppeln). Auf bestätigten Geräten rendert die Komponente
 * nichts (null) — sie kann daher gefahrlos oben auf jede Seite mit gesperrten
 * Aktionen gesetzt werden. Nutzt ausschließlich kanonische Bausteine
 * (NoticeBox, Button, CenteredDialog, SectionTile) aus „0 App Modul.md".
 */
import { useState } from "react";
import { ShieldCheck, ShieldAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CenteredDialog, DialogTitle } from "@/app/components/ui/AppDialog";
import NoticeBox from "../NoticeBox";
import Button from "../Button";
import SectionTile from "../SectionTile";
import { useDeviceTrust, confirmThisDevice } from "@/app/auth/device-trust";

export default function DeviceConfirmBanner() {
  const { t } = useTranslation();
  const trusted = useDeviceTrust();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Bestätigtes Gerät → nichts anzeigen.
  if (trusted) return null;

  const handleConfirm = async () => {
    setBusy(true);
    setError(null);
    const res = await confirmThisDevice(input);
    setBusy(false);
    if (res.ok) {
      setOpen(false);
      setInput("");
      return;
    }
    setError(
      res.error === "hash_mismatch" || res.error === "caller_not_linked_under_eudi"
        ? t("deviceTrust.errMismatch")
        : t("deviceTrust.errGeneric"),
    );
  };

  return (
    <>
      <NoticeBox tone="warning" icon={<ShieldAlert size={20} aria-hidden="true" />}>
        <p className="text-sm font-medium text-fg">{t("deviceTrust.bannerTitle")}</p>
        <p className="mt-1 leading-relaxed">{t("deviceTrust.bannerBody")}</p>
        <Button
          variant="warn"
          onClick={() => { setInput(""); setError(null); setOpen(true); }}
          block
          className="mt-3"
        >
          <ShieldCheck size={16} aria-hidden="true" /> {t("deviceTrust.confirmBtn")}
        </Button>
      </NoticeBox>

      <CenteredDialog
        open={open}
        onClose={() => { if (!busy) { setOpen(false); setError(null); setInput(""); } }}
        size="md"
      >
        <div className="flex items-center gap-3 mb-3">
          <SectionTile icon={ShieldCheck} tone="violet" />
          <DialogTitle className="text-lg font-bold text-fg">{t("deviceTrust.dialogTitle")}</DialogTitle>
        </div>
        <p className="text-sm text-fg-muted mb-4 leading-relaxed">{t("deviceTrust.dialogBody")}</p>
        <input
          type="text"
          value={input}
          onChange={(e) => { setInput(e.target.value); setError(null); }}
          placeholder={t("deviceTrust.hashPlaceholder")}
          autoFocus
          aria-label={t("deviceTrust.hashPlaceholder")}
          className="w-full px-3 py-2 bg-surface-2 border border-line rounded-lg text-sm text-fg placeholder-fg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent mb-3"
        />
        {error && (
          <NoticeBox tone="danger" className="mb-3"><p role="alert">{error}</p></NoticeBox>
        )}
        <div className="flex gap-2">
          <Button onClick={handleConfirm} disabled={busy || !input.trim()} block className="flex-1">
            <ShieldCheck size={14} aria-hidden="true" /> {t("deviceTrust.confirmBtn")}
          </Button>
          <Button
            variant="secondary"
            onClick={() => { setOpen(false); setError(null); setInput(""); }}
            disabled={busy}
            block
            className="flex-1 border border-line"
          >
            {t("common.cancel")}
          </Button>
        </div>
      </CenteredDialog>
    </>
  );
}
