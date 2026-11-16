import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { Archive, CalendarHeart, Download, EyeOff, Plus, Share2, Tag } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import { isChildAccount } from "@/app/lib/child-lock";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import SettingRow from "../SettingRow";
import RadioCardGroup from "../RadioCardGroup";
import ChoicePills from "../ChoicePills";
import NoticeBox from "../NoticeBox";
import SelectField from "../SelectField";
import InlineError from "../InlineError";
import Button from "../Button";
import TextField from "../TextField";
import { TransferPrioritySection } from "./TransferSettingsTab";
import { loadPersistedChats } from "@/app/lib/chats";
import {
  hideMomentPeriod,
  loadMomentsHidden,
  MOMENTS_HIDDEN_EVENT,
  showMomentPerson,
  showMomentPeriod,
  type HiddenPeriod,
} from "@/app/lib/moment-hidden";
import { appLocale } from "@/app/lib/clock-format";
import {
  loadOnThisDayHidden,
  loadOnThisDayOn,
  saveOnThisDayOn,
  showOnThisDayAgain,
  ON_THIS_DAY_EVENT,
  type OnThisDayHidden,
} from "@/app/lib/moment-on-this-day";
import { isHiddenConversation } from "@/app/lib/identities/hidden-identities";
import {
  loadMomentKeepRule,
  saveMomentKeepRule,
  MOMENT_KEEP_AGES,
  MOMENT_KEEP_FREE_GB,
  MOMENT_KEEP_GROUP_CHOICES,
  type MomentKeepAge,
  type MomentKeepFreeGb,
  type MomentKeepGroup,
  type MomentKeepMode,
  type MomentKeepRule,
} from "@/app/lib/moment-keep";
import {
  loadGiveTags,
  loadKeepSmallDefault,
  loadOriginalAlways,
  loadTakeTags,
  saveGiveTags,
  saveTakeTags,
  loadSendPlaceDefault,
  saveKeepSmallDefault,
  saveOriginalAlways,
  saveSendPlaceDefault,
} from "@/app/lib/moment-media-receive";

interface KreisSettingsTabProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
  /** 1490bq: the gear in „Alle Momente" opens the page with this section open. */
  initialSection?: SectionKey;
}

// Struktur A (0 App Module.md 0.1.5, 0.1.61): eine Sektion offen, jede mit ihrer Zusammenfassung.
export type SectionKey = "keep" | "originals" | "tags" | "sharing" | "onThisDay" | "hidden" | "transferPriority";

const AGE_LABEL: Record<MomentKeepAge, string> = {
  "3m": "kreis.settings.keepAge3m",
  "1y": "kreis.settings.keepAge1y",
  "2y": "kreis.settings.keepAge2y",
  "5y": "kreis.settings.keepAge5y",
};
const GROUP_LABEL: Record<MomentKeepGroup, string> = {
  same: "kreis.settings.keepGroupSame",
  never: "kreis.settings.keepGroupNever",
  "3m": "kreis.settings.keepGroup3m",
  "1y": "kreis.settings.keepGroup1y",
};

/**
 * Einstellungen › Kreis (1490bf, Card 0.1.105). Die Seite des Kreises — was die
 * Momente auf DIESEM Gerät tun: ob es Originale von selbst holt und wie es
 * teilt — und seit 1490bq, wann Originale es verlassen dürfen („Momente
 * aufbewahren", `moment-keep.ts`) — und „An diesem Tag" (1490bh). „Stichwörter und
 * Personen" und „Ausgeblendet" kommen mit den Stücken, die ihnen eine Wirkung geben.
 */
export default function KreisSettingsTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, initialSection }: KreisSettingsTabProps) {
  const { t } = useTranslation();
  const [openSection, setOpenSection] = useState<SectionKey | null>(initialSection ?? null);
  const toggleSection = (key: SectionKey) => setOpenSection((cur) => (cur === key ? null : key));
  const [originalAlways, setOriginalAlways] = useState(() => loadOriginalAlways());
  const [keepSmall, setKeepSmall] = useState(() => loadKeepSmallDefault());
  // 1490bv: giving and taking tags — each side decides, both off.
  const [giveTags, setGiveTags] = useState(() => loadGiveTags());
  const [takeTags, setTakeTags] = useState(() => loadTakeTags());
  // 1490bu: the default of „Ort mitschicken" (off). 3444: a child account has no such switch.
  const [sendPlace, setSendPlace] = useState(() => loadSendPlaceDefault());
  const isChild = useMemo(() => isChildAccount(), []);
  const [rule, setRule] = useState<MomentKeepRule>(() => loadMomentKeepRule());
  const [ruleError, setRuleError] = useState<string | null>(null);
  // Q217: without the own cloud the rule does nothing — the notice says which case holds.
  const [cloudReady, setCloudReady] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    void import("@/app/lib/cloud-backup-engine")
      .then(({ isOwnCloudReady }) => { if (alive) setCloudReady(isOwnCloudReady()); })
      .catch(() => { if (alive) setCloudReady(false); });
    return () => { alive = false; };
  }, []);
  // 1490bh: „An diesem Tag" — the switch and the never-show list.
  const [onThisDay, setOnThisDay] = useState(() => loadOnThisDayOn());
  const [hidden, setHidden] = useState<OnThisDayHidden[]>(() => loadOnThisDayHidden());
  const [onThisDayError, setOnThisDayError] = useState<string | null>(null);
  useEffect(() => {
    const on = () => { setOnThisDay(loadOnThisDayOn()); setHidden(loadOnThisDayHidden()); };
    window.addEventListener(ON_THIS_DAY_EVENT, on);
    return () => window.removeEventListener(ON_THIS_DAY_EVENT, on);
  }, []);
  const hiddenLabel = (h: OnThisDayHidden) => h.kind === "moment"
    ? t("kreis.settings.onThisDayHiddenPicture", { year: h.year })
    : h.kind === "album"
      ? t("kreis.settings.onThisDayHiddenAlbum", { name: h.name })
      : new Intl.DateTimeFormat(appLocale(), { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${h.date}T12:00:00`));
  // 1490bw: „Ausgeblendet" — persons and periods off this phone.
  const [hiddenList, setHiddenList] = useState(() => loadMomentsHidden());
  const [periodOpen, setPeriodOpen] = useState(false);
  const [periodFrom, setPeriodFrom] = useState("");
  const [periodTo, setPeriodTo] = useState("");
  const [hiddenError, setHiddenError] = useState<string | null>(null);
  useEffect(() => {
    const on = () => setHiddenList(loadMomentsHidden());
    window.addEventListener(MOMENTS_HIDDEN_EVENT, on);
    return () => window.removeEventListener(MOMENTS_HIDDEN_EVENT, on);
  }, []);
  const dayFormat = new Intl.DateTimeFormat(appLocale(), { day: "numeric", month: "long", year: "numeric" });
  const periodLabel = (p: HiddenPeriod) => {
    const a = dayFormat.format(new Date(`${p.from}T12:00:00`));
    const b = dayFormat.format(new Date(`${p.to}T12:00:00`));
    return p.from === p.to ? a : t("kreis.settings.hiddenPeriod", { from: a, to: b });
  };
  const hiddenSummary = [...hiddenList.people.map((p) => p.name), ...hiddenList.periods.map(periodLabel)];
  const hiddenDone = (ok: boolean) => { setHiddenError(ok ? null : t("kreis.settings.keepNotSaved")); return ok; };
  const groups = useMemo(() => loadPersistedChats().filter((c) => c.isGroup && !isHiddenConversation(c)), []);
  const changeRule = (next: MomentKeepRule) => {
    if (!saveMomentKeepRule(next)) { setRuleError(t("kreis.settings.keepNotSaved")); return; }
    setRuleError(null);
    setRule(loadMomentKeepRule());
  };
  const size = t("kreis.settings.keepGb", { count: rule.freeGb });
  const age = t(AGE_LABEL[rule.age]);
  const keepSummary = rule.mode === "space"
    ? t("kreis.settings.keepSummarySpace", { size })
    : rule.mode === "age"
      ? t("kreis.settings.keepSummaryAge", { age })
      : rule.mode === "both"
        ? t("kreis.settings.keepSummaryBoth", { size, age })
        : t("kreis.settings.keepAll");

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("dashboard.kreis")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto space-y-4">
          <CollapsibleSection
            variant="card"
            title={t("kreis.settings.keepTitle")}
            subtitle={keepSummary}
            leading={<SectionTile icon={Archive} tone="pink" />}
            isOpen={openSection === "keep"}
            onToggle={() => toggleSection("keep")}
          >
            <div className="p-3 space-y-3">
              <RadioCardGroup<MomentKeepMode>
                ariaLabel={t("kreis.settings.keepAria")}
                value={rule.mode}
                onChange={(mode) => changeRule({ ...rule, mode })}
                options={[
                  { value: "all", label: t("kreis.settings.keepAll"), description: t("kreis.settings.keepAllHint") },
                  { value: "space", label: t("kreis.settings.keepSpace"), description: t("kreis.settings.keepSpaceHint", { size }) },
                  { value: "age", label: t("kreis.settings.keepAge"), description: t("kreis.settings.keepAgeHint", { age }) },
                  { value: "both", label: t("kreis.settings.keepBoth"), description: t("kreis.settings.keepBothHint") },
                ]}
              />
              {(rule.mode === "space" || rule.mode === "both") && (
                <div className="space-y-1.5">
                  <p className="text-xs text-fg">{t("kreis.settings.keepFreeLabel")}</p>
                  <ChoicePills<string>
                    ariaLabel={t("kreis.settings.keepFreeLabel")}
                    value={String(rule.freeGb)}
                    onChange={(v) => changeRule({ ...rule, freeGb: Number(v) as MomentKeepFreeGb })}
                    options={MOMENT_KEEP_FREE_GB.map((gb) => ({ value: String(gb), label: t("kreis.settings.keepGb", { count: gb }) }))}
                  />
                </div>
              )}
              {(rule.mode === "age" || rule.mode === "both") && (
                <div className="space-y-1.5">
                  <p className="text-xs text-fg">{t("kreis.settings.keepAgeLabel")}</p>
                  <ChoicePills<MomentKeepAge>
                    ariaLabel={t("kreis.settings.keepAgeLabel")}
                    value={rule.age}
                    onChange={(v) => changeRule({ ...rule, age: v })}
                    options={MOMENT_KEEP_AGES.map((a) => ({ value: a, label: t(AGE_LABEL[a]) }))}
                  />
                </div>
              )}
              {cloudReady !== null && (
                <NoticeBox tone={cloudReady ? "info" : "warning"}>
                  {t(cloudReady ? "kreis.settings.keepWithCloud" : "kreis.settings.keepWithoutCloud")}
                </NoticeBox>
              )}
              {groups.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-fg-muted">{t("kreis.settings.keepPerGroup")}</p>
                  {groups.map((g) => (
                    <SelectField<MomentKeepGroup>
                      key={g.id}
                      size="sm"
                      label={g.name}
                      value={rule.groups[g.id] ?? "same"}
                      onChange={(v) => changeRule({ ...rule, groups: { ...rule.groups, [g.id]: v } })}
                      options={MOMENT_KEEP_GROUP_CHOICES.map((c) => ({ value: c, label: t(GROUP_LABEL[c]) }))}
                    />
                  ))}
                  <p className="text-xs text-fg-muted">{t("kreis.settings.keepPerGroupHint")}</p>
                </div>
              )}
              <InlineError>{ruleError}</InlineError>
            </div>
          </CollapsibleSection>
          <CollapsibleSection
            variant="card"
            title={t("kreis.settings.originalsTitle")}
            subtitle={originalAlways ? t("kreis.settings.originalsAlways") : t("kreis.settings.originalsSmall")}
            leading={<SectionTile icon={Download} tone="blue" />}
            isOpen={openSection === "originals"}
            onToggle={() => toggleSection("originals")}
          >
            <div className="p-3 space-y-3">
              <SettingRow
                title={t("kreis.settings.originalAlways")}
                hint={t("kreis.settings.originalAlwaysHint")}
                checked={originalAlways}
                onChange={(next) => { saveOriginalAlways(next); setOriginalAlways(loadOriginalAlways()); }}
              />
              {/* 0.1.62: der Ort, an dem die Grenze steht — sie bleibt dort, eine Einstellung hat einen Ort. */}
              <p className="text-xs text-fg-muted">{t("kreis.settings.originalsSignpost")}</p>
            </div>
          </CollapsibleSection>
          <CollapsibleSection
            variant="card"
            title={t("kreis.settings.tagsTitle")}
            subtitle={giveTags || takeTags
              ? [giveTags && t("kreis.settings.tagsGiveShort"), takeTags && t("kreis.settings.tagsTakeShort")].filter(Boolean).join(" · ")
              : t("kreis.ownBoxTitle")}
            leading={<SectionTile icon={Tag} tone="pink" />}
            isOpen={openSection === "tags"}
            onToggle={() => toggleSection("tags")}
          >
            <div className="p-3 space-y-3">
              <SettingRow
                title={t("kreis.settings.tagsGive")}
                hint={t("kreis.settings.tagsGiveHint")}
                checked={giveTags}
                onChange={(next) => { saveGiveTags(next); setGiveTags(loadGiveTags()); }}
              />
              <SettingRow
                title={t("kreis.settings.tagsTake")}
                hint={t("kreis.settings.tagsTakeHint")}
                checked={takeTags}
                onChange={(next) => { saveTakeTags(next); setTakeTags(loadTakeTags()); }}
              />
              <p className="text-xs text-fg-muted">{t("kreis.settings.tagsBothOff")}</p>
            </div>
          </CollapsibleSection>
          <CollapsibleSection
            variant="card"
            title={t("kreis.settings.sharingTitle")}
            subtitle={`${keepSmall ? t("kreis.settings.sharingKeepSmall") : t("kreis.settings.sharingSmallAndOriginal")}${isChild ? "" : ` · ${sendPlace ? t("kreis.settings.sharingWithPlace") : t("kreis.settings.sharingWithoutPlace")}`}`}
            leading={<SectionTile icon={Share2} tone="pink" />}
            isOpen={openSection === "sharing"}
            onToggle={() => toggleSection("sharing")}
          >
            <div className="p-3 space-y-3">
              <SettingRow
                title={t("kreis.composeKeepSmall")}
                hint={t("kreis.settings.keepSmallDefaultHint")}
                checked={keepSmall}
                onChange={(next) => { saveKeepSmallDefault(next); setKeepSmall(loadKeepSmallDefault()); }}
              />
              {!isChild && (
                <SettingRow
                  title={t("kreis.composeSendPlace")}
                  hint={t("kreis.settings.sendPlaceDefaultHint")}
                  checked={sendPlace}
                  onChange={(next) => { saveSendPlaceDefault(next); setSendPlace(loadSendPlaceDefault()); }}
                />
              )}
            </div>
          </CollapsibleSection>
          <CollapsibleSection
            variant="card"
            title={t("kreis.settings.onThisDayTitle")}
            subtitle={onThisDay ? t("kreis.settings.onThisDayOn") : t("kreis.settings.onThisDayOff")}
            leading={<SectionTile icon={CalendarHeart} tone="pink" />}
            isOpen={openSection === "onThisDay"}
            onToggle={() => toggleSection("onThisDay")}
          >
            <div className="p-3 space-y-3">
              <SettingRow
                title={t("kreis.settings.onThisDayShow")}
                hint={t("kreis.settings.onThisDayShowHint")}
                checked={onThisDay}
                onChange={(next) => {
                  if (!saveOnThisDayOn(next)) { setOnThisDayError(t("kreis.settings.keepNotSaved")); return; }
                  setOnThisDayError(null);
                  setOnThisDay(loadOnThisDayOn());
                }}
              />
              <p className="text-xs font-medium text-fg-muted">{t("kreis.settings.onThisDayNeverTitle")}</p>
              {hidden.length === 0 ? (
                <p className="text-xs text-fg-muted">{t("kreis.settings.onThisDayNeverEmpty")}</p>
              ) : (
                <div className="rounded-2xl border border-line divide-y divide-line">
                  {hidden.map((h) => {
                    const label = hiddenLabel(h);
                    return (
                      <div key={h.kind === "moment" ? `m:${h.id}` : h.kind === "album" ? `a:${h.name}` : `d:${h.date}`} className="flex items-center gap-3 px-3 py-2">
                        <p className="flex-1 min-w-0 text-sm text-fg">{label}</p>
                        <Button
                          variant="secondary"
                          size="sm"
                          aria-label={t("kreis.settings.onThisDayShowAgainAria", { name: label })}
                          onClick={() => {
                            if (!showOnThisDayAgain(h)) { setOnThisDayError(t("kreis.settings.keepNotSaved")); return; }
                            setOnThisDayError(null);
                            setHidden(loadOnThisDayHidden());
                          }}
                        >
                          {t("kreis.settings.onThisDayShowAgain")}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
              <InlineError>{onThisDayError}</InlineError>
            </div>
          </CollapsibleSection>
          <CollapsibleSection
            variant="card"
            title={t("kreis.settings.hiddenTitle")}
            subtitle={hiddenSummary.length ? hiddenSummary.join(" · ") : t("kreis.settings.hiddenNothingShort")}
            leading={<SectionTile icon={EyeOff} tone="pink" />}
            isOpen={openSection === "hidden"}
            onToggle={() => toggleSection("hidden")}
          >
            <div className="p-3 space-y-3">
              {hiddenSummary.length === 0 ? (
                <p className="text-xs text-fg-muted">{t("kreis.settings.hiddenNothing")}</p>
              ) : (
                <div className="rounded-2xl border border-line divide-y divide-line">
                  {hiddenList.people.map((p) => (
                    <div key={`p:${p.deviceId}`} className="flex items-center gap-3 px-3 py-2">
                      <p className="flex-1 min-w-0 text-sm text-fg">{p.name}</p>
                      <Button variant="secondary" size="sm" aria-label={t("kreis.settings.onThisDayShowAgainAria", { name: p.name })} onClick={() => hiddenDone(showMomentPerson(p.deviceId))}>
                        {t("kreis.settings.onThisDayShowAgain")}
                      </Button>
                    </div>
                  ))}
                  {hiddenList.periods.map((p) => (
                    <div key={`t:${p.from}:${p.to}`} className="flex items-center gap-3 px-3 py-2">
                      <p className="flex-1 min-w-0 text-sm text-fg">{periodLabel(p)}</p>
                      <Button variant="secondary" size="sm" aria-label={t("kreis.settings.onThisDayShowAgainAria", { name: periodLabel(p) })} onClick={() => hiddenDone(showMomentPeriod(p))}>
                        {t("kreis.settings.onThisDayShowAgain")}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              {periodOpen ? (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <TextField form="date" size="sm" value={periodFrom} onChange={setPeriodFrom} className="flex-1 min-w-0" ariaLabel={t("kreis.settings.hiddenPeriodFrom")} />
                    <span className="shrink-0 text-xs text-fg-muted">–</span>
                    <TextField form="date" size="sm" value={periodTo} onChange={setPeriodTo} className="flex-1 min-w-0" ariaLabel={t("kreis.settings.hiddenPeriodTo")} />
                  </div>
                  <Button
                    variant="primary"
                    block
                    disabled={!periodFrom || !periodTo}
                    onClick={() => {
                      if (hiddenDone(hideMomentPeriod(periodFrom, periodTo))) { setPeriodOpen(false); setPeriodFrom(""); setPeriodTo(""); }
                    }}
                  >
                    {t("kreis.settings.hiddenPeriodAction")}
                  </Button>
                </div>
              ) : (
                <Button variant="secondary" onClick={() => setPeriodOpen(true)}>
                  <Plus size={16} aria-hidden="true" />
                  {t("kreis.settings.hiddenPeriodAdd")}
                </Button>
              )}
              <p className="text-xs text-fg-muted">{t("kreis.settings.hiddenHint")}</p>
              <InlineError>{hiddenError}</InlineError>
            </div>
          </CollapsibleSection>
          {/* 894 (0.36) — Vorrang des Kreises in der Übertragungs-Schleuse.
              4937l: moved here unchanged from the App settings; its own round
              follows at 4949. */}
          <TransferPrioritySection
            kinds={["kreis"]}
            openSection={openSection}
            onToggle={(key) => toggleSection(key as SectionKey)}
          />
        </div>
      </div>
    </div>
  );
}
