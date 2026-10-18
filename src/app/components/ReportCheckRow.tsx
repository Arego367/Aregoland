/**
 * A row of the report window's check lists (0.1.38 whole-row tap, square check —
 * several at once). Its own file since 3400: the public page's report window
 * (PageReportWindow.tsx, no word list in that bundle) draws the same rows as
 * the app's (ReportSheet.tsx).
 */
import { Check } from "lucide-react";
import { cn } from "@/app/components/ui/utils";

export default function ReportCheckRow({ on, onToggle, disabled = false, children }: {
  on: boolean;
  onToggle: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        "w-full flex items-center gap-3 min-h-[44px] px-3 py-2 rounded-lg border text-sm text-start transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 disabled:cursor-not-allowed",
        on ? "bg-accent-soft border-accent/40 text-fg" : "bg-surface border-line text-fg hover:bg-surface-2",
      )}
    >
      <span className="flex-1 min-w-0">{children}</span>
      <span
        aria-hidden="true"
        className={cn(
          "shrink-0 w-5 h-5 rounded-md border flex items-center justify-center",
          on ? "bg-accent border-accent text-accent-fg" : "border-line-strong",
        )}
      >
        {on && <Check size={14} />}
      </span>
    </button>
  );
}
