import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import ActionRow from "../ActionRow";
import Button from "../Button";
import InlineError from "../InlineError";
import NoticeBox from "../NoticeBox";
import { fetchRoles, roleOfThisAccount, takeRoleOnServer, type TestRole } from "@/app/lib/testmode/roles-api";
import { getOwnDeviceName } from "@/app/auth/identity";
import { roleLostAtStart } from "@/app/lib/testmode/test-mode-state";

const noop = () => {};

/**
 * 5741: how often the role pick asks whether the server still gives this
 * account a role. firefox-laptop forgot its role after one „no role" answer at
 * a reload for new code (02.12, 12:05Z) while the server still gave it to this
 * very account — the pick showed the role taken, greyed, and the device stood
 * silent for an hour.
 */
const OWN_ROLE_ASK_MS = 60_000;

/**
 * „Testrolle wählen" (3461ac, sheet part 3; Aras 3461ab: one tap takes it).
 * Stands before the test account is in use, so the header has no account
 * menu. A taken role is shown, disabled, with the device that holds it.
 */
export default function TestRolePickScreen({ onTaken }: { onTaken: (role: string) => void }) {
  const { t } = useTranslation();
  const [roles, setRoles] = useState<TestRole[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadFailed(false);
    const r = await fetchRoles();
    if (r) setRoles(r); else setLoadFailed(true);
  }, []);
  useEffect(() => { void load(); }, [load]);
  // The host hands a new callback each render; the ask runs once per mount.
  const takenRef = useRef(onTaken);
  takenRef.current = onTaken;
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      const r = await roleOfThisAccount();
      if (stopped) return;
      if (r.state === "holds") { takenRef.current(r.role); return; }
      timer = setTimeout(() => void ask(), OWN_ROLE_ASK_MS);
    };
    void ask();
    return () => { stopped = true; clearTimeout(timer); };
  }, []);

  const take = async (role: string) => {
    setBusy(role);
    setError(null);
    const r = await takeRoleOnServer(role, getOwnDeviceName());
    setBusy(null);
    if (r.outcome === "taken") return onTaken(role);
    if (r.outcome === "already_holds" && r.holds) return onTaken(r.holds);
    if (r.outcome === "role_taken") { setError(t("testmode.role.takenMeanwhile")); void load(); return; }
    setError(t(r.outcome === "no_session" ? "testmode.role.noSession" : "testmode.role.takeFailed"));
  };

  const lost = roleLostAtStart();
  const name = (r: TestRole) => t(`testmode.role.names.${r.role}`, { defaultValue: r.label });

  return (
    <div className="inset-visible z-50 bg-background text-fg flex flex-col safe-edges">
      <AppHeader
        title={t("testmode.role.title")}
        showBack={false}
        noAccountMenu
        onOpenProfile={noop}
        onOpenQRCode={noop}
        onOpenSettings={noop}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-20`}>
        <div className="space-y-3 max-w-lg mx-auto">
          <p className="text-sm text-fg-muted">{t("testmode.role.intro")}</p>
          {lost && (
            <NoticeBox tone="warning">
              {t("testmode.role.lostAtStart", { role: t(`testmode.role.names.${lost}`, { defaultValue: lost }) })}
            </NoticeBox>
          )}
          {loadFailed && (
            <div className="space-y-2">
              <InlineError>{t("testmode.role.loadFailed")}</InlineError>
              <Button variant="secondary" size="sm" onClick={() => void load()}>{t("testmode.role.retry")}</Button>
            </div>
          )}
          {roles && (
            <div className="bg-surface rounded-2xl border border-line divide-y divide-line overflow-hidden">
              {roles.map((r) => (
                <ActionRow
                  key={r.role}
                  title={name(r)}
                  subtitle={r.taken ? undefined : t("testmode.role.free")}
                  actionLabel={t("testmode.role.take")}
                  onAction={() => void take(r.role)}
                  disabled={r.taken || busy !== null}
                  disabledHint={r.taken ? t("testmode.role.taken", { device: r.device ?? "" }) : undefined}
                />
              ))}
            </div>
          )}
          <InlineError>{error}</InlineError>
        </div>
      </div>
    </div>
  );
}
