/**
 * A space its founder closed, while the close is not over there yet
 * (0 App Module.md 0.1.90, cover sheet 2096).
 *
 * The close is a Sendung of the founder's, and its object is the space: it
 * keeps its row in the founder's list until every member has acknowledged the
 * death AND the server teardown has gone through (the Nachklang of 0.1.68).
 * Then the row goes by itself, with no word and no movement.
 *
 * What the row never says: how many members are still open, who they are, or
 * why. That is a statement about other people (**P9**). The data has it
 * (`pending` in the death book), the screen does not.
 */
import { useState } from "react";
import { Clock, Lock } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "@/app/components/Button";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
} from "@/app/components/ui/AppDialog";
import type { ClosingSpace } from "@/app/lib/space-death";
import InlineError from "./InlineError";

/** The eight solid icon tones (0.1.2) — the circle stands where a picture would, so it is opaque (0.1.63). */
const CIRCLE_TONES = [
  "bg-icon-amber-solid",
  "bg-icon-green-solid",
  "bg-icon-teal-solid",
  "bg-icon-cyan-solid",
  "bg-icon-blue-solid",
  "bg-icon-indigo-solid",
  "bg-icon-violet-solid",
  "bg-icon-pink-solid",
] as const;

function circleTone(id: string): string {
  let sum = 0;
  for (let i = 0; i < id.length; i++) sum = (sum + id.charCodeAt(i)) % 997;
  return CIRCLE_TONES[sum % CIRCLE_TONES.length];
}

/** Two letters (0.1.63): first of the first word + first of the second, else the second of the first. No name: `?`. */
export function circleInitials(name: string | null): string {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  const first = words[0];
  const second = words[1]?.[0] ?? first[1] ?? "";
  return (first[0] + second).toUpperCase();
}

/** The house's letters in a solid circle — also the unfinished house's row (5527q). */
export function HouseLettersCircle({ id, name, size }: { id: string; name: string | null; size: "row" | "sheet" }) {
  const cls = size === "row" ? "w-14 h-14 text-lg" : "w-16 h-16 text-xl";
  return (
    <span
      aria-hidden="true"
      className={`${cls} shrink-0 rounded-full flex items-center justify-center font-bold text-white ${circleTone(id)}`}
    >
      {circleInitials(name)}
    </span>
  );
}

function Circle({ space, size }: { space: ClosingSpace; size: "row" | "sheet" }) {
  return <HouseLettersCircle id={space.spaceId} name={space.name} size={size} />;
}

/**
 * The one state line: Uhr + word. Sign aria-hidden, the word carries it (R5).
 * A span, because in the sheet it sits inside the dialog description, which is
 * a paragraph itself.
 */
function StateLine({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <span className={`flex items-center gap-1 text-xs text-fg-muted ${className ?? ""}`}>
      <Clock size={12} className="shrink-0" aria-hidden="true" />
      <span>{t("spaces.closingInDelivery")}</span>
    </span>
  );
}

function ClosedLine() {
  const { t } = useTranslation();
  return (
    <span className="flex items-center gap-1 text-xs text-fg-muted">
      <Lock size={12} className="shrink-0" aria-hidden="true" />
      <span>{t("spaces.deadListLabel")}</span>
    </span>
  );
}

export function ClosingSpaceRow({
  space,
  touchTeardown,
  onTeardown,
  onHide,
}: {
  space: ClosingSpace;
  /** The teardown is owed and only a deliberate tap can sign it (`requiresTouchToSign`). */
  touchTeardown: boolean;
  onTeardown: () => Promise<void>;
  onHide: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // 6008: a teardown that throws says so under its button.
  const [failed, setFailed] = useState(false);
  const name = space.name ?? t("spaces.closingUnnamed");

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full text-start min-w-0 flex items-center gap-3 p-3 rounded-2xl border border-line bg-surface"
      >
        <Circle space={space} size="row" />
        <div className="flex-1 min-w-0 flex flex-col justify-center">
          <h3 className="text-base font-bold truncate flex items-center gap-1.5 text-fg">
            {name}
            <Lock size={12} className="shrink-0 text-fg-muted" aria-hidden="true" />
          </h3>
          <p className="text-[10px] mt-0.5 text-fg-muted">{t("spaces.deadListLabel")}</p>
          <StateLine className="mt-1" />
          {touchTeardown && (
            <p className="text-xs mt-1 text-fg-muted">{t("spaces.closingTeardownTouch")}</p>
          )}
        </div>
      </button>

      <CenteredAlertDialog open={open} onOpenChange={setOpen}>
        <div className="flex justify-center mb-3">
          <Circle space={space} size="sheet" />
        </div>
        <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2 break-words">
          {name}
        </AlertDialogTitle>
        <AlertDialogDescription className="flex flex-col items-center gap-1 mb-5">
          <ClosedLine />
          <StateLine />
        </AlertDialogDescription>

        {touchTeardown ? (
          <div className="flex flex-col items-center gap-2 mb-5">
            <p className="text-sm text-fg text-center leading-relaxed">{t("spaces.closingTeardownTouch")}</p>
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setFailed(false);
                try { await onTeardown(); }
                catch { setFailed(true); }
                finally { setBusy(false); }
              }}
            >
              {t("spaces.closingTeardownButton")}
            </Button>
            <InlineError>{failed ? t("spaces.closingTeardownFailed") : null}</InlineError>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2 mb-5">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => { setOpen(false); onHide(); }}
            >
              {t("spaces.deadRemoveLocal")}
            </Button>
            <p className="text-xs text-fg-muted text-center leading-relaxed">{t("spaces.closingRemoveHint")}</p>
          </div>
        )}

        <AlertDialogCancel asChild>
          <Button variant="secondary" block>
            {t("common.close")}
          </Button>
        </AlertDialogCancel>
      </CenteredAlertDialog>
    </>
  );
}
