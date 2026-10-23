/**
 * „Hast du gefunden, was du suchst?" (3295o, design Hilfe-Fenster-3295) —
 * under the search hits of the Help card and at the end of every chapter of
 * the Bedienung. Ja or Nein, sent only on a tap (bedienung-found.ts); the line
 * under the buttons says beforehand what goes. Ja → thanks; Nein → thanks and
 * the way to „Neues Anliegen". Nothing is kept on the device: the parent keys
 * this block by chapter and word, so a new search or chapter asks anew.
 *
 * Built from blocks: a `SettingsCard` (0.1.6) with two `Button`s (0.1.7), the
 * answer a `NoticeBox` (0.1.12) in place — it is the answer to one's own tap.
 */
import { useState } from "react";
import { Check, Info, Plus, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import LiveRegion from "./LiveRegion";
import NoticeBox from "./NoticeBox";
import SettingsCard from "./SettingsCard";
import { sendFoundFeedback } from "@/app/lib/bedienung-found";

export default function FoundFeedback({
  chapter, query, onNewRequest,
}: {
  chapter: string | null;
  query: string | null;
  onNewRequest?: () => void;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<"ask" | "sending" | "ja" | "nein" | "failed">("ask");
  const word = query?.trim() || null;

  const answer = async (found: boolean) => {
    setState("sending");
    const ok = await sendFoundFeedback({ chapter, query: word, found });
    setState(ok ? (found ? "ja" : "nein") : "failed");
  };

  if (state === "ja") {
    return <NoticeBox tone="accent" icon={<Check size={14} aria-hidden="true" />}>{t("help.foundThanksYes")}</NoticeBox>;
  }
  if (state === "nein") {
    return (
      <NoticeBox tone="info" icon={<Info size={14} aria-hidden="true" />}>
        <p>{t("help.foundThanksNo")}</p>
        {onNewRequest && (
          <Button variant="secondary" size="sm" className="mt-2" onClick={onNewRequest}>
            <Plus size={16} aria-hidden="true" />
            {t("help.newRequest")}
          </Button>
        )}
      </NoticeBox>
    );
  }
  return (
    <SettingsCard>
      <p className="text-sm font-semibold mb-2">{t("help.foundQuestion")}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={() => void answer(true)} disabled={state === "sending"}>
          <Check size={16} aria-hidden="true" />
          {t("help.foundYes")}
        </Button>
        <Button variant="secondary" size="sm" onClick={() => void answer(false)} disabled={state === "sending"}>
          <X size={16} aria-hidden="true" />
          {t("help.foundNo")}
        </Button>
      </div>
      <p className="mt-2 text-xs text-fg-muted">
        {t(word && chapter ? "help.foundWhatGoes" : word ? "help.foundWhatGoesWord" : "help.foundWhatGoesChapter")}
      </p>
      <LiveRegion tone="polite">
        {state === "failed" && <p className="mt-1 text-xs text-danger">{t("help.foundFailed")}</p>}
      </LiveRegion>
    </SettingsCard>
  );
}
