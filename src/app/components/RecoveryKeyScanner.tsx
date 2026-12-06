/**
 * The app's scanner for a recovery key's QR code, as its own piece (5356cr).
 *
 * The locked device („Dieses Gerät ist stillgelegt", `AccountLockedModal`) sits
 * in the start chain; the camera and code reader are loaded only when the
 * person taps „QR-Code scannen" — this file is imported lazily for that. A
 * recovery key's QR text is no Aregoland link: any read code goes to `onRead`
 * as its raw text, and the caller compares it as the key.
 */
import { useEffect } from "react";
import { useTranslation } from "@/i18n/react";
import { useCodeScanner } from "@/app/hooks/use-code-scanner";
import Button from "./Button";
import NoticeBox from "./NoticeBox";
import LiveRegion from "./LiveRegion";

const REGION = "recovery-key-scan-region";

export default function RecoveryKeyScanner({ onRead, onCancel }: {
  /** The code's text; the scanner has stopped. */
  onRead: (raw: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const scanner = useCodeScanner({
    regionId: REGION,
    onMatch: (r) => {
      scanner.stop();
      onRead(r.type === "unknown" ? r.raw : "");
    },
    noCameraText: t("settings.fskParentNoCamera"),
  });

  useEffect(() => {
    scanner.start();
    return () => scanner.stop();
    // Starts once with the piece; `scanner` changes identity per render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="mb-3 space-y-2">
      <div id={REGION} className="w-full rounded-xl overflow-hidden" />
      <LiveRegion tone="assertive">
        {scanner.cameraError && <NoticeBox tone="warning"><p>{scanner.cameraError}</p></NoticeBox>}
      </LiveRegion>
      <Button variant="secondary" block onClick={() => { scanner.stop(); onCancel(); }}>{t("common.cancel")}</Button>
    </div>
  );
}
