import { useCallback, useEffect, useState } from "react";
import { Copy } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { cn } from "./ui/utils";
import Button from "./Button";
import { showAppToast } from "@/app/lib/app-toast";
import { base32Decode } from "@/app/lib/passwords/base32";
import { splitCode, totp, totpSecondsLeft } from "@/app/lib/passwords/totp";
import type { OtpAccount } from "@/app/lib/passwords/otpauth";

// Ein laufender Einmal-Code (`0 App Module.md` 0.1.99): 6 oder 8 Ziffern, die
// alle 30 (60) Sekunden wechseln, mit der Restzeit als Ring UND in Worten.
//
// Zwei Größen, ein Aussehen: `row` (am Ende einer Tresor-Zeile, der Code selbst
// ist der Kopier-Knopf) und `large` (im Eintrag, Kasten wie 0.1.70 mit Kopieren,
// die Restzeit-Zeile darunter).
//
// Nichts wird angesagt, wenn der Code wechselt — eine Live-Region, die alle 30 s
// je Eintrag spricht, redete über alles. Die Sprachausgabe hört Code und
// Restzeit, wenn sie auf dem Knopf landet; Kopieren bestätigt der Toast.
//
// Der Schlüssel liegt nie länger im React-Zustand als ein Rendern: `secretRef`
// löst ihn bei jedem Rechnen frisch auf, gehalten wird nur der fertige Code.

/** Ab hier warnt der Ring: der Code gilt noch, aber Kopieren kann zu spät sein. */
const WARN_SECONDS = 5;

export interface OneTimeCodeProps {
  /** Was der Tresor zum Schlüssel auflöst — bei jedem Rechnen neu gefragt. */
  secretRef: () => OtpAccount | null | undefined;
  size: "row" | "large";
  /** Name des Dienstes — für den Knopf-Namen und den Toast. */
  label: string;
  className?: string;
}

/** Code + Restzeit, sekündlich nachgezogen; `null`, solange (oder wenn) es keinen Schlüssel gibt. */
function useRunningCode(secretRef: OneTimeCodeProps["secretRef"]) {
  const [state, setState] = useState<{ code: string; left: number; period: number } | null>(null);
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      const account = secretRef();
      const secret = account ? base32Decode(account.secret) : null;
      if (!account || !secret?.length) {
        if (alive) setState(null);
        return;
      }
      const now = Date.now();
      const code = await totp(secret, now, account);
      if (alive) setState({ code, left: totpSecondsLeft(now, account.period), period: account.period });
    };
    void tick();
    const id = setInterval(() => void tick(), 1000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [secretRef]);
  return state;
}

function Ring({ left, period, size }: { left: number; period: number; size: number }) {
  const r = size / 2 - 2.5;
  const c = 2 * Math.PI * r;
  const warn = left <= WARN_SECONDS;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" className="shrink-0 -rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={3} className="stroke-line-strong" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        strokeWidth={3}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - left / period)}
        className={cn(
          warn ? "stroke-warning" : "stroke-accent",
          // Mit Animationen gleitet der Ring, ohne springt er einmal je Sekunde.
          "motion-safe:transition-[stroke-dashoffset] motion-safe:duration-1000 motion-safe:ease-linear",
        )}
      />
    </svg>
  );
}

export default function OneTimeCode({ secretRef, size, label, className }: OneTimeCodeProps) {
  const { t } = useTranslation();
  const running = useRunningCode(secretRef);

  const copy = useCallback(async () => {
    if (!running) return;
    try {
      await navigator.clipboard.writeText(running.code);
      showAppToast({ type: "success", text: t("passwords.codeCopied", { name: label }), durationMs: 3000 });
    } catch {
      showAppToast({ type: "warning", text: t("common.copyFailedByHand") });
    }
  }, [running, label, t]);

  const shown = running ? splitCode(running.code) : "··· ···";
  const spoken = running ? running.code.split("").join(" ") : "";
  const warn = !!running && running.left <= WARN_SECONDS;

  if (size === "row") {
    // Aras, F2 in 597l: der Code läuft in der Liste, ein Tipp darauf kopiert —
    // und daneben steht ein Knopf „Kopieren", damit es für alle klar ist. Die
    // Zeile des Tresors stellt beides in eine zweite Reihe unter den Namen.
    return (
      <span className={cn("flex items-center gap-1", className)}>
        <button
          type="button"
          onClick={copy}
          disabled={!running}
          aria-label={
            running
              ? t("passwords.codeRowAria", { name: label, code: spoken, seconds: running.left })
              : t("passwords.codeUnavailable", { name: label })
          }
          className={cn(
            "min-h-[44px] flex items-center gap-2 rounded-lg px-2 font-mono font-semibold text-fg tabular-nums",
            "hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
          )}
        >
          <span aria-hidden="true" className="whitespace-nowrap">{shown}</span>
          {running && <Ring left={running.left} period={running.period} size={22} />}
        </button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={copy}
          disabled={!running}
          aria-label={t("passwords.copyCodeFor", { name: label })}
        >
          <Copy size={15} aria-hidden="true" />
          {t("common.copy")}
        </Button>
      </span>
    );
  }

  return (
    <div
      role="group"
      aria-label={t("passwords.codeLargeAria", { name: label })}
      className={cn("rounded-xl border border-line bg-surface-2 p-4 text-center space-y-2", className)}
    >
      <p className="text-3xl font-mono font-semibold text-fg tabular-nums">
        <span aria-hidden="true" className="select-all">{shown}</span>
        <span className="sr-only">{spoken}</span>
      </p>
      {running && (
        <p className={cn("flex items-center justify-center gap-2 text-xs", warn ? "text-warning" : "text-fg-muted")}>
          <Ring left={running.left} period={running.period} size={18} />
          <span>{t("passwords.secondsLeft", { seconds: running.left })}</span>
        </p>
      )}
      <Button type="button" variant="soft" size="sm" onClick={copy} disabled={!running}>
        <Copy size={15} aria-hidden="true" />
        {t("passwords.copyCode")}
      </Button>
    </div>
  );
}
