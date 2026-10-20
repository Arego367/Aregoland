import { useEffect, useMemo, useState } from "react";
import { Check, ChevronRight, Minus, Pause, Play, X } from "lucide-react";
import TestProfilesPage, { LoadedProfileLines } from "./TestProfilesPage";
import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import Button from "../Button";
import TestBackRow from "./TestBackRow";
import { formatClock } from "@/app/lib/clock-format";
import { getEditionInfo, type EditionInfo } from "@/app/lib/edition-version";
import { getOwnDeviceName } from "@/app/auth/identity";
import { SCENARIO_CATALOG } from "@/app/lib/testmode/catalog";
import { categoryRows, pauseTestRun, resumeTestRun, useTestRun, type CategoryRow } from "@/app/lib/testmode/test-run";
import { keepScreenAwake } from "@/app/lib/testmode/screen-awake";
import type { Scenario } from "@/app/lib/testmode/scenarios";

/**
 * „Testlauf" (3461ac, sheet part 4; Aras 3461s: a screen of its own). Read
 * from a distance on a device that stays open 24/7 — large type, and the
 * screen is kept on while it shows. Every state is word + icon, never colour
 * alone.
 */
export default function TestRunScreen({ onClose, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: {
  onClose: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp: () => void;
}) {
  const { t } = useTranslation();
  const run = useTestRun();
  const [edition, setEdition] = useState<EditionInfo | null>(null);
  const [profilesOpen, setProfilesOpen] = useState(false);
  useEffect(() => { void getEditionInfo().then(setEdition, () => {}); }, []);
  useEffect(() => keepScreenAwake(), []);

  const scenarioTitle = (s: Scenario) => t(`testmode.scenario.${s.id}.title`, { defaultValue: s.id });
  const stepTitle = (s: Scenario, step: string) => t(`testmode.scenario.${s.id}.steps.${step}`, { defaultValue: step });
  const categoryName = (c: string) => t(`testmode.categories.${c}`, { defaultValue: c });

  const rows = useMemo(
    () => categoryRows(SCENARIO_CATALOG, new Set(run.caps ?? []), run.results),
    [run.caps, run.results],
  );
  const build = typeof __GIT_HASH__ === "string" ? __GIT_HASH__.slice(0, 8) : edition?.version ?? "";
  const role = run.role ? t(`testmode.role.names.${run.role}`, { defaultValue: run.role }) : "";
  const cur = run.current;
  const paused = !run.running;
  if (profilesOpen && run.role) {
    return (
      <TestProfilesPage
        role={role}
        onBack={() => setProfilesOpen(false)}
        menu={{ onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }}
      />
    );
  }

  return (
    <div className="inset-visible z-50 bg-background text-fg flex flex-col safe-edges">
      <AppHeader
        title={t("testmode.run.title")}
        onBack={onClose}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-20`}>
        <div className="space-y-3 max-w-lg mx-auto">
          <div className="bg-surface rounded-2xl border border-line p-4">
            <p className="text-3xl font-bold">{role}</p>
            <p className="text-base text-fg-muted mt-1">
              {t("testmode.run.device", { device: getOwnDeviceName(), system: edition?.system ?? "Web", version: build })}
            </p>
          </div>

          <div className="bg-surface rounded-2xl border border-line p-4 space-y-3" aria-live="polite">
            <p className="text-xs font-bold text-fg-muted uppercase tracking-wider">
              {t(paused ? "testmode.run.paused" : "testmode.run.running")}
            </p>
            {paused ? (
              <>
                {run.pausedAt !== null && <p className="text-xl font-semibold">{t("testmode.run.pausedSince", { time: formatClock(run.pausedAt) })}</p>}
                {run.next && <p className="text-base text-fg-muted">{t("testmode.run.pausedNext", { scenario: scenarioTitle(run.next) })}</p>}
              </>
            ) : cur ? (
              <>
                <p className="text-xl font-semibold">
                  {t("testmode.run.scenarioLine", { category: categoryName(cur.scenario.category), scenario: scenarioTitle(cur.scenario) })}
                </p>
                {cur.step && (
                  <p className="text-base text-fg-muted">
                    {t("testmode.run.stepLine", {
                      n: Math.max(1, cur.scenario.steps.indexOf(cur.step) + 1),
                      m: cur.scenario.steps.length,
                      step: stepTitle(cur.scenario, cur.step),
                    })}
                  </p>
                )}
              </>
            ) : null}
            <Button variant="secondary" size="lg" block onClick={() => (paused ? resumeTestRun() : pauseTestRun())}>
              {paused ? <Play size={20} aria-hidden="true" /> : <Pause size={20} aria-hidden="true" />}
              {t(paused ? "testmode.run.resume" : "testmode.run.pause")}
            </Button>
          </div>

          {rows.length > 0 && (
            <div className="bg-surface rounded-2xl border border-line divide-y divide-line overflow-hidden">
              {rows.map((r) => <CategoryLine key={r.category} row={r} name={categoryName(r.category)} stepTitle={stepTitle} />)}
            </div>
          )}

          {/* 3461ck: the test profile — which one is loaded, and the page to load/save one. */}
          <button
            type="button"
            onClick={() => setProfilesOpen(true)}
            className="w-full text-start bg-surface rounded-2xl border border-line p-4 flex items-center gap-3 hover:bg-fg/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <div className="min-w-0 flex-1"><LoadedProfileLines /></div>
            <ChevronRight size={20} aria-hidden="true" className="text-fg-muted shrink-0" />
          </button>

          <div className="bg-surface rounded-2xl border border-line overflow-hidden">
            <TestBackRow />
          </div>
        </div>
      </div>
    </div>
  );
}

function CategoryLine({ row, name, stepTitle }: {
  row: CategoryRow;
  name: string;
  stepTitle: (s: Scenario, step: string) => string;
}) {
  const { t } = useTranslation();
  const tile =
    row.state === "ok" ? "bg-safe-soft text-safe" : row.state === "failed" ? "bg-danger-soft text-danger" : "bg-surface-2 text-fg-muted";
  const Icon = row.state === "ok" ? Check : row.state === "failed" ? X : Minus;
  const status =
    row.state === "ok"
      ? t("testmode.run.ok", { time: row.at !== null ? formatClock(row.at) : "" })
      : row.state === "failed"
        ? t("testmode.run.failed", { time: row.at !== null ? formatClock(row.at) : "" })
        : t("testmode.run.absent");
  let reason = "";
  if (row.state === "absent") {
    reason = t("testmode.run.needs", { what: row.needs.map((n) => t(`testmode.needs.${n}`, { defaultValue: n })).join(", ") });
  } else if (row.failed) {
    const s = SCENARIO_CATALOG.find((x) => x.id === row.failed?.scenario);
    const step = s && row.failed.failedStep ? stepTitle(s, row.failed.failedStep) : null;
    reason = [step, row.failed.error].filter(Boolean).join(": ");
  }
  return (
    <div className="flex items-start gap-3 p-4">
      <span className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${tile}`} aria-hidden="true">
        <Icon size={20} />
      </span>
      <div className="min-w-0">
        <p className="text-lg font-semibold">{name}</p>
        <p className="text-base">{status}</p>
        {reason && <p className="text-sm text-fg-muted mt-0.5">{reason}</p>}
      </div>
    </div>
  );
}
