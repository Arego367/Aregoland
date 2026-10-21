import { useCallback, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import Button from "../Button";
import AddEntryButton from "../AddEntryButton";
import InlineError from "../InlineError";
import TextField from "../TextField";
import { ConfirmDialog } from "../ui/AppDialog";
import { formatDateTime } from "@/app/lib/clock-format";
import { deleteProfileOnServer, fetchProfiles, type SavedProfile } from "@/app/lib/testmode/roles-api";
import { loadProfile, saveCurrentAsProfile } from "@/app/lib/testmode/profiles";
import { loadedProfile } from "@/app/lib/testmode/test-mode-state";

export interface AccountMenu {
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp: () => void;
}

/** The card „Testprofil“: which profile the test data came from (3461ck, sheet part 1/2). */
export function LoadedProfileLines() {
  const { t } = useTranslation();
  const p = loadedProfile();
  return (
    <>
      <p className="text-xs font-bold text-fg-muted uppercase tracking-wider">{t("testmode.profile.head")}</p>
      <p className="text-lg font-semibold">{p?.name ?? t("testmode.profile.own")}</p>
      {p && (
        <p className="text-sm text-fg-muted">
          {p.name === null
            ? t("testmode.profile.ownLine", { time: formatDateTime(p.at) })
            : t("testmode.profile.loadedLine", { time: formatDateTime(p.at) })}
        </p>
      )}
    </>
  );
}

/**
 * „Testprofile“ (3461ck; Aras 3461cj, variant B): the loaded profile, the
 * role's saved profiles with „Laden“ and a delete button each (0.1.14 „One
 * action plus deleting the entry itself“), and „Aktuellen Stand speichern“.
 */
export default function TestProfilesPage({ role, onBack, menu }: { role: string; onBack: () => void; menu: AccountMenu }) {
  const { t } = useTranslation();
  const [profiles, setProfiles] = useState<SavedProfile[] | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [, setTick] = useState(0);

  const refresh = useCallback(async () => {
    const list = await fetchProfiles();
    setListFailed(list === null);
    if (list) setProfiles(list);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const taken = !!profiles?.some((p) => p.name === name.trim());
  const failed = () => setError(t("testmode.profile.actionFailed"));

  return (
    <div className="inset-visible z-50 bg-background text-fg flex flex-col safe-edges">
      <AppHeader title={t("testmode.profile.title")} onBack={onBack} {...menu} />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-20`}>
        <div className="space-y-3 max-w-lg mx-auto">
          <div className="bg-surface rounded-2xl border border-line p-4">
            <p className="text-xs font-bold text-fg-muted uppercase tracking-wider">{t("testmode.profile.loaded")}</p>
            <div className="mt-1"><LoadedProfileLinesBody /></div>
          </div>

          <h2 className="text-sm font-semibold text-fg-muted px-1">{t("testmode.profile.saved", { role })}</h2>
          {listFailed && <InlineError>{t("testmode.profile.listFailed")}</InlineError>}
          {profiles && (
            <div className="bg-surface rounded-2xl border border-line divide-y divide-line overflow-hidden">
              {profiles.length === 0 && <p className="p-4 text-sm text-fg-muted">{t("testmode.profile.none")}</p>}
              {profiles.map((p) => (
                <div key={p.name} className="flex items-center gap-2 p-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium truncate">{p.name}</p>
                    <p className="text-xs text-fg-muted">{t("testmode.profile.savedLine", { time: formatDateTime(p.savedAt) })}</p>
                  </div>
                  <Button variant="secondary" size="sm" onClick={() => setLoading(p.name)}>{t("testmode.profile.load")}</Button>
                  <Button variant="ghost" size="icon" aria-label={t("testmode.profile.deleteAria", { name: p.name })} onClick={() => setDeleting(p.name)}>
                    <Trash2 size={18} aria-hidden="true" />
                  </Button>
                </div>
              ))}
            </div>
          )}
          <AddEntryButton label={t("testmode.profile.add")} onClick={() => { setName(""); setSaving(true); }} />
          <InlineError>{error}</InlineError>
        </div>
      </div>

      <ConfirmDialog
        open={loading !== null}
        onOpenChange={(o) => { if (!o) setLoading(null); }}
        variant="delete"
        title={t("testmode.profile.loadTitle", { name: loading ?? "" })}
        description={t("testmode.profile.loadText")}
        cancelLabel={t("testmode.profile.cancel")}
        confirmLabel={t("testmode.profile.loadConfirm")}
        finalDescription={t("testmode.profile.loadSure")}
        onConfirm={() => {
          const n = loading;
          setLoading(null);
          if (n) void loadProfile(n).then((ok) => { if (ok) { setError(null); setTick((x) => x + 1); } else failed(); });
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => { if (!o) setDeleting(null); }}
        variant="delete"
        title={t("testmode.profile.deleteTitle", { name: deleting ?? "" })}
        description={t("testmode.profile.deleteText")}
        cancelLabel={t("testmode.profile.cancel")}
        confirmLabel={t("testmode.profile.deleteConfirm")}
        onConfirm={() => {
          const n = deleting;
          setDeleting(null);
          if (n) void deleteProfileOnServer(n).then((ok) => { if (ok) { setError(null); void refresh(); } else failed(); });
        }}
      />
      <ConfirmDialog
        open={saving}
        onOpenChange={(o) => { if (!o) setSaving(false); }}
        title={t("testmode.profile.saveTitle")}
        description={t("testmode.profile.saveText", { role })}
        cancelLabel={t("testmode.profile.cancel")}
        confirmLabel={t("testmode.profile.save")}
        confirmDisabled={!name.trim()}
        onConfirm={() => {
          const n = name.trim();
          setSaving(false);
          if (n) void saveCurrentAsProfile(n).then((ok) => { if (ok) { setError(null); void refresh(); } else failed(); });
        }}
      >
        <TextField value={name} onChange={setName} maxLength={60} label={t("testmode.profile.nameLabel")} autoFocus />
        {taken && <p className="text-xs text-warning mt-1">{t("testmode.profile.nameTaken")}</p>}
        {/* 3497: the copy is a real person's own data and lies readable on dev — said before it goes. */}
        <p className="text-xs text-fg-muted mt-2">{t("testmode.profile.saveServer")}</p>
      </ConfirmDialog>
    </div>
  );
}

/** The two lines under the head (the page's „Geladen“ card has its own head). */
function LoadedProfileLinesBody() {
  const { t } = useTranslation();
  const p = loadedProfile();
  return (
    <>
      <p className="text-lg font-semibold">{p?.name ?? t("testmode.profile.own")}</p>
      {p && (
        <p className="text-sm text-fg-muted">
          {p.name === null
            ? t("testmode.profile.ownLine", { time: formatDateTime(p.at) })
            : t("testmode.profile.loadedLine", { time: formatDateTime(p.at) })}
        </p>
      )}
    </>
  );
}
