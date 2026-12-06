/**
 * „Neu vergeben" on the Konto-Rettung page (5356cp; sheet
 * Konto-Rettung-Erneuern-5356.html, pills „Neu vergeben", „Ohne alten
 * Schlüssel"; Aras 5356ck).
 *
 * One window, four faces:
 *  • `ask`   „Alten Schlüssel zeigen": QR-Code scannen / Wörter eingeben /
 *            Habe ich nicht mehr / Abbrechen.
 *  • `scan`  the app's scanner inside the same window (as Familie → Elternteil
 *            scannen); a read code is tried as the old key at once.
 *  • `words` „Alte Wörter eingeben": the 7 words, „Weiter" / „Abbrechen".
 *  • `none`  „Ohne alten Schlüssel": the 7 days with their date,
 *            „Neuen Schlüssel erzeugen" / „Abbrechen".
 * With the old key the new one holds at once on every device; without it, it
 * waits (`recovery-key-renew.ts`). Texts of the two refusals: designer 5356cv —
 * a wrong key says whether it was typed or scanned; „Ohne alten Schlüssel"
 * names the rule that holds (a key already waits / an own device said „Nein")
 * before the tap, with „Neuen Schlüssel erzeugen" disabled. Either way the new key goes to the page,
 * which shows it once, exactly as after „Rettung hinterlegen".
 */
import { useEffect, useState } from "react";
import { KeyRound, Loader2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
} from "@/app/components/ui/AppDialog";
import { useCodeScanner } from "@/app/hooks/use-code-scanner";
import { formatDate } from "@/app/lib/clock-format";
import type { NewRecoveryKey } from "@/app/lib/crypto/recovery-key";
import { PENDING_WAIT_DAYS, renewWithOldKey, renewWithoutOldKey, type RenewOutcome } from "@/app/auth/recovery-key-renew";
import { pendingState, type PendingState } from "@/app/auth/account-proof-pending";
import Button from "../Button";
import TextField from "../TextField";
import LiveRegion from "../LiveRegion";
import NoticeBox from "../NoticeBox";

type Face = "ask" | "scan" | "words" | "none";

const SCAN_REGION = "recovery-renew-scan-region";
const DAY_MS = 24 * 60 * 60 * 1000;

export default function RecoveryRenewDialog({ open, pending, onClose, onRenewed }: {
  open: boolean;
  /** What the page knows about a pending key — decides whether „Ohne alten Schlüssel" may go on. */
  pending: PendingState;
  onClose: () => void;
  /** The new key, to be shown once; `waiting` when it was made without the old one. */
  onRenewed: (key: NewRecoveryKey, waiting: boolean) => void;
}) {
  const { t } = useTranslation();
  const [face, setFace] = useState<Face>("ask");
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** A refusal learned at the tap (another device's key or „Nein" arrived meanwhile). */
  const [learned, setLearned] = useState<PendingState | null>(null);

  const scanner = useCodeScanner({
    regionId: SCAN_REGION,
    // The recovery key's QR text is no Aregoland link: any read code is tried as the old key.
    onMatch: (r) => {
      const raw = r.type === "unknown" ? r.raw : null;
      scanner.stop();
      setFace("ask");
      if (raw) void tryOld(raw, "qr");
      else setError(t("settings.nestRecoveryRenewWrongQr"));
    },
    noCameraText: t("settings.fskParentNoCamera"),
  });

  useEffect(() => {
    if (open) return;
    // Closing forgets everything typed.
    setFace("ask");
    setWords("");
    setError(null);
    setLearned(null);
    setBusy(false);
  }, [open]);

  const close = () => {
    if (busy) return;
    scanner.stop();
    onClose();
  };

  const tryOld = async (text: string, from: "words" | "qr") => {
    setBusy(true);
    setError(null);
    try {
      const out = await renewWithOldKey(text);
      if (out.ok) { onRenewed(out.key, false); return; }
      setError(t(out.reason === "wrong"
        ? (from === "qr" ? "settings.nestRecoveryRenewWrongQr" : "settings.nestRecoveryRenewWrong")
        : "settings.nestRecoveryCopyFailed"));
    } catch {
      setError(t("settings.nestRecoveryCopyFailed"));
    } finally {
      setBusy(false);
    }
  };

  const makeWithout = async () => {
    setBusy(true);
    setError(null);
    try {
      const out: RenewOutcome = await renewWithoutOldKey();
      if (out.ok) { onRenewed(out.key, true); return; }
      if (out.reason === "refused") setLearned(await pendingState().catch(() => null));
      else setError(t("settings.nestRecoveryCopyFailed"));
    } catch {
      setError(t("settings.nestRecoveryCopyFailed"));
    } finally {
      setBusy(false);
    }
  };

  // Which rule holds against a key without the old one — known before the tap.
  const rule = learned && learned.state !== "none" ? learned : pending;
  const refusal = rule.state === "waiting"
    ? t("settings.nestRecoveryRenewWaiting", { date: formatDate(rule.until, { day: "numeric", month: "long" }) })
    : rule.state === "stopped" ? t("settings.nestRecoveryRenewStopped") : null;

  const go = (next: Face) => {
    setError(null);
    setFace(next);
    if (next === "scan") scanner.start();
  };

  const until = formatDate(Date.now() + PENDING_WAIT_DAYS * DAY_MS, { day: "numeric", month: "long" });
  const title = face === "words" ? "nestRecoveryOldWordsTitle" : face === "none" ? "nestRecoveryNoOldTitle" : "nestRecoveryOldTitle";
  const body = face === "words"
    ? t("settings.nestRecoveryOldWordsBody")
    : face === "none" ? t("settings.nestRecoveryNoOldBody", { date: until }) : t("settings.nestRecoveryOldBody");
  const spinner = busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null;
  const cancel = (
    <Button variant="secondary" className="border border-line" block disabled={busy} onClick={() => (face === "ask" ? close() : go("ask"))}>
      {t("common.cancel")}
    </Button>
  );

  return (
    <CenteredAlertDialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
      <div className="flex justify-center mb-4">
        <div className="bg-accent-soft p-4 rounded-2xl text-accent"><KeyRound size={32} aria-hidden="true" /></div>
      </div>
      <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">{t(`settings.${title}`)}</AlertDialogTitle>
      <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-4">{body}</AlertDialogDescription>

      {face === "words" && (
        <div className="mb-4">
          <TextField
            value={words}
            onChange={(v) => { setWords(v); setError(null); }}
            ariaLabel={t("settings.nestRecoveryOldWordsTitle")}
            size="sm"
            autoFocus
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            error={error ?? undefined}
          />
        </div>
      )}

      {face === "scan" && (
        <div className="mb-4 space-y-2">
          <div id={SCAN_REGION} className="w-full rounded-xl overflow-hidden" />
          <LiveRegion tone="assertive">
            {scanner.cameraError && <NoticeBox tone="warning"><p>{scanner.cameraError}</p></NoticeBox>}
          </LiveRegion>
        </div>
      )}

      {/* Present from the start (0.1.64); in `words` the error stands under the field. */}
      <LiveRegion tone="assertive" className="mb-4 empty:mb-0">
        {error && face !== "words" && <NoticeBox tone="warning"><p>{error}</p></NoticeBox>}
        {!error && face === "none" && refusal && <NoticeBox tone="warning"><p>{refusal}</p></NoticeBox>}
      </LiveRegion>

      <div className="flex flex-col gap-2">
        {face === "ask" && (
          <>
            <Button block disabled={busy} onClick={() => go("scan")}>{spinner}{t("settings.nestRecoveryOldScan")}</Button>
            <Button variant="secondary" className="border border-line" block disabled={busy} onClick={() => go("words")}>{t("settings.nestRecoveryOldWords")}</Button>
            <Button variant="secondary" className="border border-line" block disabled={busy} onClick={() => go("none")}>{t("settings.nestRecoveryOldNone")}</Button>
          </>
        )}
        {face === "words" && (
          <Button block disabled={busy || !words.trim()} onClick={() => void tryOld(words, "words")}>{spinner}{t("common.next")}</Button>
        )}
        {face === "none" && (
          <Button block disabled={busy || !!refusal} onClick={() => void makeWithout()}>{spinner}{t("settings.nestRecoveryNoOldMake")}</Button>
        )}
        {face === "scan"
          ? <Button variant="secondary" className="border border-line" block onClick={() => { scanner.stop(); go("ask"); }}>{t("common.cancel")}</Button>
          : cancel}
      </div>
    </CenteredAlertDialog>
  );
}
