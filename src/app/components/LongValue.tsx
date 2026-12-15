import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Check, Copy, Printer } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { cn } from "./ui/utils";
import Button from "./Button";
import InlineError from "./InlineError";

// Der EINE Kasten für einen langen Wert, den ein Mensch Gruppe für Gruppe
// abliest oder ausdruckt (`0 App Module.md` 0.1.98): der 2FA-Schlüssel zum
// Abtippen in eine Authenticator-App, ein gewürfeltes Passwort, die Notfall-Codes.
//
// Abgrenzung: kurz und auf einen Blick → `CodeReadout` (0.1.70). Mitschnitte und
// Protokolle, deren Zeilen mit hängendem Einzug umbrechen und die man am Stück
// kopiert → `ReadoutField` (0.1.46). Dieser Wert MUSS umbrechen —
// 32 Zeichen mit weitem Abstand passen auf kein Handy —, aber nur ZWISCHEN den
// Gruppen, nie in einer: sonst verliert der Lesende seine Stelle.
//
// Kopieren kopiert den Wert ohne die Anzeige-Lücken. Vorgabe AUS (Grund wie bei
// 0.1.70); an nur, wo der Wert auf diesem Gerät weiterlandet.

const COPIED_MS = 2000;

interface LongValueBaseProps {
  /** `grouped`: in Gruppen mit Lücke. `plain`: am Stück, bricht überall. `list`: mehrere Codes in zwei Spalten. */
  form: "grouped" | "plain" | "list";
  /** Gruppengröße bei `grouped` (Vorgabe 4). Nur Anzeige — der Wert bleibt die blanken Zeichen. */
  groupSize?: number;
  /** Bei `list`: die verbrauchten Einträge (Index) — durchgestrichen, nie entfernt. */
  used?: number[];
  copy?: boolean;
  /** Nur `list`: druckt genau diesen Kasten. */
  print?: boolean;
  /**
   * 0.1.103: on the always-white show view — white box, dark text, larger and
   * centred, whatever the theme (the number read to a cashier).
   */
  onWhite?: boolean;
  className?: string;
}

type LongValueValueProps =
  | { form: "grouped" | "plain"; value: string }
  | { form: "list"; value: string[] };

type LongValueLabelProps =
  | { label: string; ariaLabel?: string }
  | { label?: undefined; ariaLabel: string };

export type LongValueProps = LongValueBaseProps & LongValueValueProps & LongValueLabelProps;

function groupsOf(value: string, size: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < value.length; i += size) out.push(value.slice(i, i + size));
  return out;
}

/** Druckt die Codes in einem unsichtbaren Rahmen — nur sie, nicht die ganze App. */
function printList(title: string, codes: string[], used: Set<number>): void {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.position = "fixed";
  frame.style.width = "0";
  frame.style.height = "0";
  frame.style.border = "0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  if (!doc) {
    frame.remove();
    return;
  }
  const h = doc.createElement("h1");
  h.textContent = title;
  h.style.font = "600 16pt sans-serif";
  doc.body.appendChild(h);
  const ol = doc.createElement("ol");
  ol.style.font = "14pt monospace";
  ol.style.columns = "2";
  ol.style.lineHeight = "2";
  codes.forEach((code, i) => {
    const li = doc.createElement("li");
    li.textContent = code;
    if (used.has(i)) li.style.textDecoration = "line-through";
    ol.appendChild(li);
  });
  doc.body.appendChild(ol);
  frame.contentWindow?.focus();
  frame.contentWindow?.print();
  setTimeout(() => frame.remove(), 1000);
}

export default function LongValue(props: LongValueProps) {
  const { form, label, ariaLabel, groupSize = 4, used = [], copy = false, print = false, onWhite = false, className } = props;
  const { t } = useTranslation();
  const autoId = useId();
  const labelId = `${autoId}-label`;
  const errorId = `${autoId}-copy-error`;
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const usedSet = new Set(used);
  const plainText = props.form === "list" ? props.value.join("\n") : props.value;

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(plainText);
    } catch {
      setCopied(false);
      setCopyFailed(true);
      return;
    }
    setCopyFailed(false);
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
  }, [plainText]);

  const name = label ?? ariaLabel ?? "";

  return (
    <div className={className}>
      {(label || copy || (print && form === "list")) && (
        <div className={cn("flex items-center gap-1 mb-1.5", label ? "justify-between" : "justify-end")}>
          {label && (
            <span id={labelId} className="text-xs font-medium text-fg-muted">
              {label}
            </span>
          )}
          <span className="flex items-center gap-1">
            {print && props.form === "list" && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => printList(name, props.value, usedSet)}
              >
                <Printer size={16} aria-hidden="true" />
                {t("common.print")}
              </Button>
            )}
            {copy && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleCopy}
                aria-describedby={copyFailed ? errorId : undefined}
              >
                {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                {copied ? t("common.copied") : t("common.copy")}
              </Button>
            )}
          </span>
        </div>
      )}
      <InlineError id={errorId} className="mb-1.5">
        {copy && copyFailed ? t("common.copyFailedByHand") : null}
      </InlineError>
      {/* live-region-ok: steht ab dem Öffnen da, nur `copied` wechselt darin. */}
      {copy && (
        <span role="status" aria-live="polite" className="sr-only">
          {copied ? t("common.copied") : ""}
        </span>
      )}
      <div
        role="group"
        aria-labelledby={label ? labelId : undefined}
        aria-label={label ? undefined : ariaLabel}
        className={
          onWhite
            ? "rounded-lg border border-black/10 bg-white p-3 font-mono text-xl text-[#111827] [&>p]:justify-center"
            : "rounded-lg border border-line bg-surface-2 p-3 font-mono text-base text-fg"
        }
      >
        {props.form === "grouped" && (
          <p className="flex flex-wrap gap-x-3 gap-y-1 tracking-[0.12em]">
            {groupsOf(props.value, groupSize).map((g, i) => (
              // Eine Gruppe bricht nie in sich — nur zwischen den Gruppen.
              <span key={i} aria-hidden="true" className="whitespace-nowrap select-all">{g}</span>
            ))}
            <span className="sr-only">{groupsOf(props.value, groupSize).map((g) => g.split("").join(" ")).join(", ")}</span>
          </p>
        )}
        {props.form === "plain" && (
          <p className="break-all select-all">
            <span aria-hidden="true">{props.value}</span>
            <span className="sr-only">{props.value.split("").join(" ")}</span>
          </p>
        )}
        {props.form === "list" && (
          <ol className="grid grid-cols-2 gap-x-4 gap-y-1">
            {props.value.map((code, i) => (
              <li
                key={i}
                className={cn("whitespace-nowrap", usedSet.has(i) && "line-through text-fg-muted opacity-60")}
              >
                <span aria-hidden="true">{code}</span>
                <span className="sr-only">
                  {code.split("").join(" ")}
                  {usedSet.has(i) ? `, ${t("longValue.used")}` : ""}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
