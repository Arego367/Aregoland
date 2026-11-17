import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { Check, Plus } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import { isChildAccount } from "@/app/lib/child-lock";
import ChoicePills from "../ChoicePills";
import NoticeBox from "../NoticeBox";
import SelectField from "../SelectField";
import InlineError from "../InlineError";
import Button from "../Button";
import TextField from "../TextField";
import { TransferPriorityBody } from "./TransferSettingsTab";
import { Group, SwitchRow } from "./SettingsGroup";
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
  /** 1490bq: the gear in „Alle Momente" opens the page scrolled to this group (4949f). */
  initialSection?: SectionKey;
}

// 4949f (card 0.1.5 Structure A, as 4936p/4937l): six groups, all open; the id
// of a group is `kreis-settings-<key>` so a way in can scroll straight to it.
export type SectionKey = "keep" | "receive" | "sharing" | "transfer" | "onThisDay" | "hidden";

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

/** 4949f: the two keep switches stand on the one mode of `moment-keep.ts` — both off = all, both on = both. */
function keepMode(space: boolean, age: boolean): MomentKeepMode {
  return space && age ? "both" : space ? "space" : age ? "age" : "all";
}

/** A list row with its label and the „Zeigen" button at the end (card rows, no inner box). */
function ShowAgainRow({ label, onShow }: { label: string; onShow: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-3 px-3 py-2">
      <p className="flex-1 min-w-0 text-sm text-fg">{label}</p>
      <Button variant="secondary" size="sm" aria-label={t("kreis.settings.onThisDayShowAgainAria", { name: label })} onClick={onShow}>
        {t("kreis.settings.onThisDayShowAgain")}
      </Button>
    </div>
  );
}

/**
 * Einstellungen › Kreis (1490bf, card 11.9; Fassung 2 4949f). What the moments
 * do on THIS device: when originals may leave it („Momente aufbewahren",
 * `moment-keep.ts`), what it takes in, how it shares, the Vorrang of the Kreis
 * in the transfer gate, „An diesem Tag" (1490bh) and „Ausgeblendet" (1490bw).
 */
export default function KreisSettingsTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, initialSection }: KreisSettingsTabProps) {
  const { t } = useTranslation();
  useEffect(() => {
    if (!initialSection) return;
    document.getElementById(`kreis-settings-${initialSection}`)?.scrollIntoView({ block: "start" });
  }, [initialSection]);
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
  // Q217: without the own cloud the rule does nothing — only that case has a notice (4949f).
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
  const hiddenDone = (ok: boolean) => { setHiddenError(ok ? null : t("kreis.settings.keepNotSaved")); return ok; };
  const groups = useMemo(() => loadPersistedChats().filter((c) => c.isGroup && !isHiddenConversation(c)), []);
  const changeRule = (next: MomentKeepRule) => {
    if (!saveMomentKeepRule(next)) { setRuleError(t("kreis.settings.keepNotSaved")); return; }
    setRuleError(null);
    setRule(loadMomentKeepRule());
  };
  const bySpace = rule.mode === "space" || rule.mode === "both";
  const byAge = rule.mode === "age" || rule.mode === "both";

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
        <div className="max-w-lg mx-auto space-y-6">
          {/* The errors stand under their card, always there, only the sentence is conditional (0.1.64). */}
          <div>
            <Group id="kreis-settings-keep" title={t("kreis.settings.keepTitle")}>
              <SwitchRow label={t("kreis.settings.keepSpaceSwitch")} checked={bySpace} onChange={(on) => changeRule({ ...rule, mode: keepMode(on, byAge) })} />
              {bySpace && (
                <div className="p-3 space-y-1.5">
                  <p className="text-xs text-fg">{t("kreis.settings.keepFreeLabel")}</p>
                  <ChoicePills<string>
                    ariaLabel={t("kreis.settings.keepFreeLabel")}
                    value={String(rule.freeGb)}
                    onChange={(v) => changeRule({ ...rule, freeGb: Number(v) as MomentKeepFreeGb })}
                    options={MOMENT_KEEP_FREE_GB.map((gb) => ({ value: String(gb), label: t("kreis.settings.keepGb", { count: gb }) }))}
                  />
                </div>
              )}
              <SwitchRow label={t("kreis.settings.keepAgeSwitch")} checked={byAge} onChange={(on) => changeRule({ ...rule, mode: keepMode(bySpace, on) })} />
              {byAge && (
                <div className="p-3 space-y-1.5">
                  <p className="text-xs text-fg">{t("kreis.settings.keepAgeLabel")}</p>
                  <ChoicePills<MomentKeepAge>
                    ariaLabel={t("kreis.settings.keepAgeLabel")}
                    value={rule.age}
                    onChange={(v) => changeRule({ ...rule, age: v })}
                    options={MOMENT_KEEP_AGES.map((a) => ({ value: a, label: t(AGE_LABEL[a]) }))}
                  />
                </div>
              )}
              {cloudReady === false && (
                <div className="p-3">
                  <NoticeBox tone="warning">{t("kreis.settings.keepNoCloud")}</NoticeBox>
                </div>
              )}
              {groups.length > 0 && (
                <div className="p-3 space-y-2">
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
                </div>
              )}
            </Group>
            <InlineError className="px-2">{ruleError}</InlineError>
          </div>

          <Group id="kreis-settings-receive" title={t("kreis.settings.groupReceive")}>
            <SwitchRow
              label={t("kreis.settings.originalAlways")}
              checked={originalAlways}
              onChange={(next) => { saveOriginalAlways(next); setOriginalAlways(loadOriginalAlways()); }}
            />
            <SwitchRow
              label={t("kreis.settings.takeTags")}
              checked={takeTags}
              onChange={(next) => { saveTakeTags(next); setTakeTags(loadTakeTags()); }}
            />
          </Group>

          <Group id="kreis-settings-sharing" title={t("kreis.settings.sharingTitle")}>
            <SwitchRow
              label={t("kreis.composeKeepSmall")}
              checked={keepSmall}
              onChange={(next) => { saveKeepSmallDefault(next); setKeepSmall(loadKeepSmallDefault()); }}
            />
            {!isChild && (
              <SwitchRow
                label={t("kreis.composeSendPlace")}
                checked={sendPlace}
                onChange={(next) => { saveSendPlaceDefault(next); setSendPlace(loadSendPlaceDefault()); }}
              />
            )}
            <SwitchRow
              label={t("kreis.settings.giveTags")}
              checked={giveTags}
              onChange={(next) => { saveGiveTags(next); setGiveTags(loadGiveTags()); }}
            />
          </Group>

          {/* 894 (0.36) — Vorrang des Kreises in der Übertragungs-Schleuse
              (4937l moved it here); the shared body without its intro and
              with this page's own label (4949f, as Menschen 4936p). */}
          <Group id="kreis-settings-transfer" title={t("kreis.settings.groupTransfer")}>
            <div className="p-3">
              <TransferPriorityBody kinds={["kreis"]} intro={false} labelFor={() => t("kreis.settings.transferRow")} />
            </div>
          </Group>

          <div>
            <Group id="kreis-settings-onThisDay" title={t("kreis.settings.onThisDayTitle")}>
              <SwitchRow
                label={t("kreis.settings.onThisDayShow")}
                checked={onThisDay}
                onChange={(next) => {
                  if (!saveOnThisDayOn(next)) { setOnThisDayError(t("kreis.settings.keepNotSaved")); return; }
                  setOnThisDayError(null);
                  setOnThisDay(loadOnThisDayOn());
                }}
              />
              {hidden.length === 0 ? (
                <div className="p-3 flex items-center justify-between gap-4">
                  <p className="text-sm font-medium text-fg">{t("kreis.settings.onThisDayNeverTitle")}</p>
                  <p className="text-sm text-fg-muted">{t("kreis.settings.nothing")}</p>
                </div>
              ) : (
                <>
                  <div className="px-3 pt-3 pb-1">
                    <p className="text-xs font-medium text-fg-muted">{t("kreis.settings.onThisDayNeverTitle")}</p>
                  </div>
                  {hidden.map((h) => (
                    <ShowAgainRow
                      key={h.kind === "moment" ? `m:${h.id}` : h.kind === "album" ? `a:${h.name}` : `d:${h.date}`}
                      label={hiddenLabel(h)}
                      onShow={() => {
                        if (!showOnThisDayAgain(h)) { setOnThisDayError(t("kreis.settings.keepNotSaved")); return; }
                        setOnThisDayError(null);
                        setHidden(loadOnThisDayHidden());
                      }}
                    />
                  ))}
                </>
              )}
            </Group>
            <InlineError className="px-2">{onThisDayError}</InlineError>
          </div>

          <div>
            <Group id="kreis-settings-hidden" title={t("kreis.settings.hiddenTitle")}>
              {hiddenList.people.map((p) => (
                <ShowAgainRow key={`p:${p.deviceId}`} label={p.name} onShow={() => hiddenDone(showMomentPerson(p.deviceId))} />
              ))}
              {hiddenList.periods.map((p) => (
                <ShowAgainRow key={`t:${p.from}:${p.to}`} label={periodLabel(p)} onShow={() => hiddenDone(showMomentPeriod(p))} />
              ))}
              <div className="p-3">
                {periodOpen ? (
                  <div className="flex items-center gap-2">
                    <TextField form="date" size="sm" value={periodFrom} onChange={setPeriodFrom} className="flex-1 min-w-0" ariaLabel={t("kreis.settings.hiddenPeriodFrom")} />
                    <span className="shrink-0 text-xs text-fg-muted">–</span>
                    <TextField form="date" size="sm" value={periodTo} onChange={setPeriodTo} className="flex-1 min-w-0" ariaLabel={t("kreis.settings.hiddenPeriodTo")} />
                    <Button
                      variant="secondary"
                      size="icon"
                      aria-label={t("kreis.settings.hiddenPeriodAdd")}
                      disabled={!periodFrom || !periodTo}
                      onClick={() => {
                        if (hiddenDone(hideMomentPeriod(periodFrom, periodTo))) { setPeriodOpen(false); setPeriodFrom(""); setPeriodTo(""); }
                      }}
                    >
                      <Check size={18} aria-hidden="true" />
                    </Button>
                  </div>
                ) : (
                  <Button variant="secondary" onClick={() => setPeriodOpen(true)}>
                    <Plus size={16} aria-hidden="true" />
                    {t("kreis.settings.hiddenPeriodAdd")}
                  </Button>
                )}
              </div>
            </Group>
            <InlineError className="px-2">{hiddenError}</InlineError>
          </div>
        </div>
      </div>
    </div>
  );
}
