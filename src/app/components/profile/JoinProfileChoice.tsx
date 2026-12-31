import { useTranslation } from "@/i18n/react";
import SettingRow from "../SettingRow";
import ChoicePills from "../ChoicePills";
import TextField from "../TextField";
import NoticeBox from "../NoticeBox";
import { effectiveJoinPick, readyProfiles, type JoinChoice } from "@/app/lib/identities/join-profile";
import { MAX_IDENTITY_NICKNAME } from "@/app/lib/identities/identity-card";

/**
 * The join dialog's profile part (sheet Profile-3217 way 2/3). `alwaysMain`:
 * the setting „Häusern immer mit meinem Hauptprofil beitreten" is on — then
 * there is no switch, only the sentence. `canCreate`: a new profile can be
 * made here (account anchor, confirmed device). The parent renders this only
 * where a choice exists at all (from 12, no guardian on the way).
 */
export default function JoinProfileChoice({ choice, onChange, alwaysMain, canCreate, mainLabel, mainNick }: {
  choice: JoinChoice;
  onChange: (next: JoinChoice) => void;
  alwaysMain: boolean;
  canCreate: boolean;
  /** „Name · AL-ID" of the main profile. */
  mainLabel: string;
  /** For the nickname placeholder. */
  mainNick: string;
}) {
  const { t } = useTranslation();
  if (alwaysMain) {
    return (
      <NoticeBox tone="info">
        {t("ownProfiles.joinAlwaysMainNote")}
      </NoticeBox>
    );
  }
  const ready = readyProfiles();
  const options = [
    ...(canCreate ? [{ value: "neu", label: t("ownProfiles.joinNew") }] : []),
    ...ready.map((r) => ({ value: r.id, label: r.nickname })),
  ];
  const pick = effectiveJoinPick(choice, canCreate);
  return (
    <div className="space-y-3">
      <SettingRow
        title={t("ownProfiles.joinUseMain")}
        description={choice.useMain ? t("ownProfiles.joinUseMainOn", { main: mainLabel }) : t("ownProfiles.joinUseMainOff")}
        checked={choice.useMain}
        onChange={(next) => onChange({ ...choice, useMain: next })}
      />
      {!choice.useMain && (
        <>
          {options.length > 1 && (
            <div>
              <p className="text-xs text-fg-muted mb-2">{t("ownProfiles.joinWhich")}</p>
              <ChoicePills
                options={options}
                value={pick}
                onChange={(v) => onChange({ ...choice, pick: v })}
                ariaLabel={t("ownProfiles.joinWhich")}
              />
            </div>
          )}
          {pick === "neu" && canCreate && (
            <TextField
              id="join-nick"
              required
              hint={choice.nick.trim() ? undefined : t("ownProfiles.joinNickNeeded")}
              value={choice.nick}
              onChange={(v) => onChange({ ...choice, pick: "neu", nick: v })}
              label={t("ownProfiles.joinNickLabel")}
              placeholder={t("ownProfiles.joinNickPlaceholder", { nick: mainNick })}
              maxLength={MAX_IDENTITY_NICKNAME}
              size="sm"
            />
          )}
        </>
      )}
    </div>
  );
}

