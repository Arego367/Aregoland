import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { Archive, Download, Share2 } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import SettingRow from "../SettingRow";
import RadioCardGroup from "../RadioCardGroup";
import ChoicePills from "../ChoicePills";
import NoticeBox from "../NoticeBox";
import SelectField from "../SelectField";
import InlineError from "../InlineError";
import { loadPersistedChats } from "@/app/lib/chats";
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
  loadKeepSmallDefault,
  loadOriginalAlways,
  saveKeepSmallDefault,
  saveOriginalAlways,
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
export type SectionKey = "keep" | "originals" | "sharing";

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
 * aufbewahren", `moment-keep.ts`). „Stichwörter und Personen", „An diesem Tag"
 * und „Ausgeblendet" kommen mit den Stücken, die ihnen eine Wirkung geben.
 */
export default function KreisSettingsTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, initialSection }: KreisSettingsTabProps) {
  const { t } = useTranslation();
  const [openSection, setOpenSection] = useState<SectionKey | null>(initialSection ?? null);
  const toggleSection = (key: SectionKey) => setOpenSection((cur) => (cur === key ? null : key));
  const [originalAlways, setOriginalAlways] = useState(() => loadOriginalAlways());
  const [keepSmall, setKeepSmall] = useState(() => loadKeepSmallDefault());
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
            title={t("kreis.settings.sharingTitle")}
            subtitle={keepSmall ? t("kreis.settings.sharingKeepSmall") : t("kreis.settings.sharingSmallAndOriginal")}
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
            </div>
          </CollapsibleSection>
        </div>
      </div>
    </div>
  );
}
