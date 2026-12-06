/**
 * A list that is still being read (0 App Module 0.1.116, built 4433ae; sheet
 * `Ladeplatzhalter-4433.html`, Fassung 2, Aras 4433y/4433ad).
 *
 * Stands only while this device's own read of the list runs (`useReadPhase`):
 * nothing for the first 150 ms, then grey shapes in the form of the list's
 * entries, after 10 s the notice with „Neu laden". Never for bytes that are
 * not on this device (0.1.69), never for a server answer, never as a screen
 * piece's Suspense fallback (0.35).
 */
import { RefreshCw } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import NoticeBox from "./NoticeBox";
import Button from "./Button";
import LiveRegion from "./LiveRegion";
import type { ReadPhase } from "@/app/hooks/use-read-phase";

/** Name widths and second-line widths, varying per row (the sheet's rhythm). */
const NAME_W = ["w-32", "w-24", "w-40", "w-20", "w-28", "w-36"];
const LINE_W = ["w-40", "w-28", "w-32", "w-36", "w-24", "w-20"];

/** One row's height in px (48 px circle + py-3) — for „at most one visible height". */
export const PLACEHOLDER_ROW_PX = 72;

export interface ReadingPlaceholderProps {
  phase: Exclude<ReadPhase, "idle">;
  /** Rows of a person list, or the plain squares of a tile grid. */
  shape: "rows" | "tiles";
  /** How many rows/tiles (`placeholderCount`). */
  count: number;
  /** The grid's own classes for `tiles` (columns and gap), so nothing jumps when the tiles come. */
  gridClassName?: string;
}

export default function ReadingPlaceholder({ phase, shape, count, gridClassName }: ReadingPlaceholderProps) {
  // 5969: ONE standing root over both phases (0.1.64, Bauform B). The grey
  // shapes come first and the late notice replaces them in place — a root
  // that only carried `role="status"` in the late branch kept the node and
  // gained the role with the text (Bauform C), so the notice stayed silent.
  return (
    <LiveRegion tone="polite">
      <PlaceholderBody phase={phase} shape={shape} count={count} gridClassName={gridClassName} />
    </LiveRegion>
  );
}

function PlaceholderBody({ phase, shape, count, gridClassName }: ReadingPlaceholderProps) {
  const { t } = useTranslation();
  if (phase === "late") {
    return (
      <div className="flex flex-col gap-3">
        <NoticeBox tone="warning" icon={<RefreshCw size={18} />}>
          <div className="flex flex-col gap-1">
            <span className="font-semibold">{t("common.readingLateTitle")}</span>
            <span>{t("common.readingLateHint")}</span>
          </div>
        </NoticeBox>
        <Button variant="primary" block onClick={() => location.reload()}>
          {t("screenLoad.reload")}
        </Button>
      </div>
    );
  }
  const n = Math.max(1, count);
  if (shape === "tiles") {
    return (
      <div aria-busy="true" data-reading-placeholder="tiles">
        <div aria-hidden="true" className={`animate-pulse ${gridClassName ?? "grid grid-cols-3 gap-2"}`}>
          {Array.from({ length: n }, (_, i) => <div key={i} className="aspect-square rounded-xl bg-surface-2" />)}
        </div>
      </div>
    );
  }
  return (
    <div aria-busy="true" data-reading-placeholder="rows">
      <div aria-hidden="true" className="animate-pulse divide-y divide-line">
        {Array.from({ length: n }, (_, i) => (
          <div key={i} className="flex items-center gap-3 px-4 py-3">
            <div className="w-12 h-12 rounded-full bg-surface-2 shrink-0" />
            <div className="min-w-0">
              <div className={`h-4 rounded-md bg-surface-2 ${NAME_W[i % NAME_W.length]}`} />
              <div className={`h-3 mt-2 rounded-md bg-surface-2 ${LINE_W[i % LINE_W.length]}`} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
