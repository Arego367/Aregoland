/**
 * DeviceConfirmBanner — Geräte-Vertrauensmodell (593a, Ein-Tipp-Siegel 717 Welle C).
 *
 * Zeigt nur auf einem NOCH NICHT EUDI-bestätigten Gerät einen Hinweis, dass
 * kritische Aktionen gesperrt sind, plus den Weg, das Gerät zu bestätigen.
 * Standard-Weg ist das EIN-TIPP-Siegel: der EUDI-Nachweis (Hash) ist per
 * E2E-Kopplungs-Umschlag mitgereist und liegt lokal vor — ein Tipp genügt
 * (Testphase; zum Live-Gang fragt genau dieser Kern die echte Wallet, siehe
 * device-trust.ts). Nur wenn der Nachweis lokal fehlt (Ausnahmefall), bleibt
 * der Einfüge-Dialog als Fallback. Auf bestätigten Geräten rendert die
 * Komponente nichts (null) — sie kann daher gefahrlos oben auf jede Seite mit
 * gesperrten Aktionen gesetzt werden. Nutzt ausschließlich kanonische Bausteine
 * (NoticeBox, Button, CenteredDialog, SectionTile) aus „0 App Module.md".
 */
import { useState } from "react";
import { ShieldCheck, ShieldAlert, Loader2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { CenteredDialog, DialogTitle } from "@/app/components/ui/AppDialog";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import Button from "../Button";
import SectionTile from "../SectionTile";
import {
  useDeviceTrust,
  confirmThisDevice,
  confirmThisDeviceWithLocalProof,
  hasLocalEudiProof,
  useGuardianHeldDevice,
  guardianHeldBody,
} from "@/app/auth/device-trust";
import TextField from "../TextField";

export default function DeviceConfirmBanner() {
  const { t } = useTranslation();
  const trusted = useDeviceTrust();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const guardianHeld = useGuardianHeldDevice();

  // Bestätigtes Gerät → nichts anzeigen.
  if (trusted) return null;

  // 1951a: Kind-Konto unter 12 mit Verwalter — es hat kein eigenes EUDI, und
  // der Anker auf dem Gerät ist ein selbst gewürfelter Mock. Kein EUDI-Text, kein
  // Knopf, kein Einfüge-Dialog: statt einer Forderung, die es nie erfüllen kann,
  // steht der Grund und wer ihn auflöst — der Verwalter, als Name (P14). Der
  // Server weist den Aufruf ohnehin ab (`child_device_needs_guardian`).
  if (guardianHeld) {
    return (
      <NoticeBox tone="warning" icon={<ShieldAlert size={20} aria-hidden="true" />}>
        <p className="text-sm font-medium text-fg">{t("deviceTrust.bannerTitle")}</p>
        <p className="mt-1 leading-relaxed">{guardianHeldBody(t)}</p>
      </NoticeBox>
    );
  }

  const oneTap = hasLocalEudiProof();

  const mapError = (code: string): string =>
    code === "hash_mismatch" || code === "caller_not_linked_under_eudi"
      ? t("deviceTrust.errMismatch")
      : t("deviceTrust.errGeneric");

  // Ein-Tipp-Siegel: mitgereister Nachweis, kein Dialog.
  const handleOneTap = async () => {
    setBusy(true);
    setError(null);
    const res = await confirmThisDeviceWithLocalProof();
    setBusy(false);
    if (!res.ok) setError(mapError(res.error));
  };

  // Einfüge-Fallback (Gerät ohne mitgereisten Nachweis).
  const handlePasteConfirm = async () => {
    setBusy(true);
    setError(null);
    const res = await confirmThisDevice(input);
    setBusy(false);
    if (res.ok) {
      setOpen(false);
      setInput("");
      return;
    }
    setError(mapError(res.error));
  };

  return (
    <>
      {/* Kein Ansage-Bereich nötig: steht beim Öffnen der Seite schon da (beim Rendern gelesen); seine Richtung ist das Verschwinden nach dem Bestätigen. */}
      <NoticeBox tone="warning" icon={<ShieldAlert size={20} aria-hidden="true" />}>
        <p className="text-sm font-medium text-fg">{t("deviceTrust.bannerTitle")}</p>
        <p className="mt-1 leading-relaxed">
          {oneTap ? t("deviceTrust.bannerBodyOneTap") : t("deviceTrust.bannerBody")}
        </p>
        {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Absage beim Erscheinen stumm. */}
        <LiveRegion tone="assertive">
          {oneTap && error && (
            <NoticeBox tone="danger" className="mt-3"><p>{error}</p></NoticeBox>
          )}
        </LiveRegion>
        <Button
          variant="warn"
          onClick={oneTap ? handleOneTap : () => { setInput(""); setError(null); setOpen(true); }}
          disabled={busy}
          block
          className="mt-3"
        >
          {busy
            ? <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            : <ShieldCheck size={16} aria-hidden="true" />}
          {t("deviceTrust.confirmBtn")}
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
        {/* Der Fehler gehoert an das Feld (0.1.37): Gefahr-Rolle plus Symbol,
            `aria-invalid` und `aria-describedby` bringt der Baustein mit — die
            eigene Hinweisbox darunter war fuer die Sprachausgabe nicht mit dem
            Feld verbunden. */}
        <TextField
          value={input}
          onChange={(v) => { setInput(v); setError(null); }}
          placeholder={t("deviceTrust.hashPlaceholder")}
          autoFocus
          ariaLabel={t("deviceTrust.hashPlaceholder")}
          error={error ?? undefined}
          size="sm"
          className="mb-3"
        />
        <div className="flex gap-2">
          <Button onClick={handlePasteConfirm} disabled={busy || !input.trim()} block className="flex-1">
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
